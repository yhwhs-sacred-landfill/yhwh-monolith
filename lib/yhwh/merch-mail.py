"""Find a recent merchant verification message over read-only TLS IMAP."""

import email
import imaplib
import json
import re
import ssl
import sys
import time
from datetime import datetime, timezone
from email import policy
from email.utils import getaddresses
from html.parser import HTMLParser


class MessageHTML(HTMLParser):
    def __init__(self):
        super().__init__()
        self.text = []
        self.links = []
        self.link = None
        self.hidden = False

    def handle_starttag(self, tag, attrs):
        if tag in ('style', 'script'):
            self.hidden = True
        if tag == 'a':
            self.link = (dict(attrs).get('href', ''), [])
        if tag in ('br', 'div', 'p', 'tr'):
            self.text.append('\n')

    def handle_endtag(self, tag):
        if tag in ('style', 'script'):
            self.hidden = False
        if tag == 'a' and self.link:
            href, label = self.link
            self.links.append((href, ' '.join(label)))
            self.link = None

    def handle_data(self, data):
        if not self.hidden:
            self.text.append(data)
            if self.link:
                self.link[1].append(data)


verification = re.compile(r'verif(?:y|ication)|confirm|activat|one[ -]time|(?:sign[ -]?in|log[ -]?in|security) code', re.I)
password_reset = re.compile(r'password reset|reset (?:your )?password|recover (?:your )?account', re.I)
code_pattern = re.compile(
    r'(?:code|PIN)(?:\s+(?:is|below))?\s*[:\-–]?\s*([0-9]{4,8})(?![0-9])'
    r'|(?<![0-9])([0-9]{4,8})\s+(?:is\s+)?(?:your|the)\s+(?:\w+[ -]){0,4}code', re.I,
)
url_pattern = re.compile(r'https://[^\s<>"\]]+')
months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split()


def addresses(message, *fields):
    return {address.lower() for _, address in getaddresses(
        [str(value) for field in fields for value in message.get_all(field, [])],
    ) if address}


def verification_data(raw, recipient, domains):
    message = email.message_from_bytes(raw, policy=policy.default)
    senders = addresses(message, 'From')
    if len(senders) != 1 or next(iter(senders)).rpartition('@')[2] not in domains:
        return None
    if recipient.lower() not in addresses(message, 'To', 'Delivered-To', 'X-Original-To'):
        return None
    subject = str(message.get('Subject', ''))
    if password_reset.search(subject):
        return None
    text, links = [], []
    for subtype in ('plain', 'html'):
        part = message.get_body(preferencelist=(subtype,))
        if part is None:
            continue
        body = part.get_content()
        if subtype == 'html':
            parser = MessageHTML()
            parser.feed(body)
            links.extend(url for url, label in parser.links if verification.search(label) and not password_reset.search(label))
            body = ''.join(parser.text)
        text.append(body)
    body = '\n'.join(text)
    if not verification.search(subject + '\n' + body):
        return None
    links.extend(url.rstrip('.,)>') for url in url_pattern.findall(body))
    codes = {before or after for before, after in code_pattern.findall(subject + '\n' + body)}
    if not codes and verification.search(subject):
        codes = set(re.findall(r'^\s*([0-9]{4,8})\s*$', body, re.M))
    result = {'links': list(dict.fromkeys(link for link in links if 0 < len(link) <= 4096))[:12]}
    if len(codes) == 1:
        result['code'] = codes.pop()
    return result if result['links'] or 'code' in result else None


def scan(mail, request):
    since = datetime.fromtimestamp(request['since'], timezone.utc)
    date = f'{since.day:02d}-{months[since.month - 1]}-{since.year}'
    seen = set()
    for domain in request['domains']:
        status, data = mail.uid('SEARCH', None, 'SINCE', date, 'FROM', '"@' + domain + '"')
        if status == 'OK' and data[0]:
            seen.update(int(uid) for uid in data[0].split())
    matches = []
    for uid in sorted(seen, reverse=True)[:12]:
        status, entries = mail.uid('FETCH', str(uid), '(INTERNALDATE BODY.PEEK[]<0.131072>)')
        if status != 'OK':
            continue
        for entry in entries:
            if not isinstance(entry, tuple):
                continue
            received = imaplib.Internaldate2tuple(entry[0])
            if received is None or time.mktime(received) < request['since']:
                continue
            try:
                result = verification_data(entry[1], request['recipient'], request['domains'])
            except (email.errors.MessageError, LookupError, ValueError):
                continue
            if result:
                matches.append(result)
    return matches


def read_mail(request):
    with imaplib.IMAP4_SSL(request['server'], 993, ssl_context=ssl.create_default_context(), timeout=8) as mail:
        mail.login(request['email'], request['password'])
        status, _ = mail.select('INBOX', readonly=True)
        if status != 'OK':
            raise imaplib.IMAP4.error('Inbox unavailable')
        if request['action'] == 'connect':
            return {'connected': True}
        until = time.monotonic() + 32
        while True:
            messages = scan(mail, request)
            if messages or time.monotonic() >= until:
                return {'messages': messages}
            time.sleep(4)
            mail.noop()


if __name__ == '__main__':
    try:
        print(json.dumps(read_mail(json.load(sys.stdin))))
    except ssl.SSLError:
        print(json.dumps({'error': 'The IMAP server could not establish a trusted TLS connection.'}))
    except imaplib.IMAP4.error:
        print(json.dumps({'error': 'The IMAP server rejected the connection. Check the mailbox address and app password.'}))
    except (OSError, ValueError):
        print(json.dumps({'error': 'The mailbox could not be reached. Check the IMAP server and try again.'}))

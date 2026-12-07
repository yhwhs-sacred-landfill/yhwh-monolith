import Gdk from 'gi://Gdk?version=3.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=3.0';
import JSC from 'gi://JavaScriptCore?version=4.1';
import WebKit from 'gi://WebKit2?version=4.1';
import { origin, page, registerResources } from './resources.js';
import { binnamonWindowShape } from '../../lib/binnamon-shape.mjs';

const id = 'com.thedynamiclinker.Sinammon';
GLib.set_prgname(id);
GLib.set_application_name('Sinammon');
const application = new Gtk.Application({ application_id: id, flags: Gio.ApplicationFlags.HANDLES_COMMAND_LINE });
const profile = GLib.getenv('SINAMMON_PROFILE');
const ui = GLib.getenv('SINAMMON_UI');
const root = GLib.getenv('SINAMMON_ROOT');
const node = GLib.getenv('SINAMMON_NODE');
const binnamon = GLib.getenv('YHWH_BINNAMON_BRIDGE_DIR');

let window, view, subprocess, stream, ready;
let nextID = 0;
const pending = new Map();
const openings = [];
const token = GLib.uuid_string_random();
const encode = new TextEncoder();
const decode = new TextDecoder();
function send(message) {
  stream.write_all(encode.encode(JSON.stringify(message) + '\n'), null);
}
function emit(channel, value) {
  if (view.get_uri() !== page) return;
  view.evaluate_javascript(`window.sinammonEvent?.(${JSON.stringify(channel)},${JSON.stringify(value ?? null)})`,
    -1, null, page, null, (web, result) => {
      try { web.evaluate_javascript_finish(result); }
      catch (error) { console.error(error.message); }
    });
}

function fail(error) {
  if (!window) return;
  console.error(error);
  const dialog = new Gtk.MessageDialog({ transient_for: window, modal: true, message_type: Gtk.MessageType.ERROR,
    buttons: Gtk.ButtonsType.CLOSE, text: 'Sinammon could not continue', secondary_text: error });
  dialog.connect('response', () => { dialog.destroy(); window?.destroy(); });
  dialog.show();
}

function choose(action, directory, { name, title } = {}) {
  const save = action === Gtk.FileChooserAction.SAVE;
  const dialog = Gtk.FileChooserNative.new(title || (save ? 'Save As' : action === Gtk.FileChooserAction.SELECT_FOLDER ? 'Choose a Folder' : 'Open a File'),
    window, action, save ? 'Save' : 'Open', 'Cancel');
  dialog.set_current_folder(directory);
  if (save) {
    dialog.set_current_name(name);
    dialog.set_do_overwrite_confirmation(true);
  }
  return new Promise(resolve => {
    dialog.connect('response', (_dialog, response) => {
      const filename = response === Gtk.ResponseType.ACCEPT ? dialog.get_filename() : null;
      dialog.destroy();
      resolve(filename);
    });
    dialog.show();
  });
}

function confirmQuit() {
  window.present();
  const dialog = new Gtk.MessageDialog({ transient_for: window, modal: true, message_type: Gtk.MessageType.WARNING,
    text: 'Quit Sinammon?', secondary_text: 'Quitting will stop any terminal tasks still running.' });
  dialog.add_button('Cancel', Gtk.ResponseType.CANCEL);
  dialog.add_button('Quit Sinammon', Gtk.ResponseType.ACCEPT);
  dialog.set_default_response(Gtk.ResponseType.CANCEL);
  return new Promise(resolve => {
    dialog.connect('response', (_dialog, response) => {
      dialog.destroy();
      resolve(response === Gtk.ResponseType.ACCEPT);
    });
    dialog.show();
  });
}

const clipboard = () => Gtk.Clipboard.get(Gdk.SELECTION_CLIPBOARD);
const file = filename => Gio.File.new_for_path(filename);
const openURI = uri => Gio.AppInfo.launch_default_for_uri(uri, Gdk.Display.get_default().get_app_launch_context());
function reveal(filename) {
  return new Promise((resolve, reject) => {
    const uri = file(filename).get_uri();
    Gio.DBus.session.call('org.freedesktop.FileManager1', '/org/freedesktop/FileManager1', 'org.freedesktop.FileManager1',
      'ShowItems', new GLib.Variant('(ass)', [[uri], '']), null, Gio.DBusCallFlags.NONE, 2500, null, (bus, result) => {
        try { bus.call_finish(result); resolve(); }
        catch {
          try { openURI(file(filename).get_parent()?.get_uri() || uri); resolve(); }
          catch (error) { reject(error); }
        }
      });
  });
}
function nativeOperations(media) {
  return {
    openURI,
    openPath: filename => openURI(file(filename).get_uri()),
    reveal,
    trash: filename => new Promise((resolve, reject) => {
      file(filename).trash_async(GLib.PRIORITY_DEFAULT, null, (target, result) => {
        try { resolve(target.trash_finish(result)); }
        catch (error) { reject(error); }
      });
    }),
    copy: text => { clipboard().set_text(text, -1); clipboard().store(); },
    choose: (kind, directory, title) => choose(kind === 'directory' ? Gtk.FileChooserAction.SELECT_FOLDER : Gtk.FileChooserAction.OPEN, directory, { title }),
    save: (directory, name) => choose(Gtk.FileChooserAction.SAVE, directory, { name }),
    confirmQuit,
    focusShape: layout => {
      const surface = window.get_window();
      const rectangles = binnamonWindowShape(layout, surface.get_width(), surface.get_height());
      const region = rectangles.length ? new imports.cairo.Region() : null;
      for (const rect of rectangles) region.unionRectangle(rect);
      surface.shape_combine_region(region, 0, 0);
    },
    media,
  };
}

function readMessages(input, operations) {
  input.read_line_async(GLib.PRIORITY_DEFAULT, null, (reader, result) => {
    if (!window) return;
    try {
      const [line] = reader.read_line_finish_utf8(result);
      if (line === null) {
        if (ready !== false) fail('The shared YHWH process exited.');
        return;
      }
      const message = JSON.parse(line);
      if (message.type === 'reply') {
        const reply = pending.get(message.id);
        pending.delete(message.id);
        reply?.(message);
      } else if (message.type === 'native') {
        const { operation, args, id: requestID } = message;
        Promise.resolve().then(() => operations[operation](...args))
          .then(value => { if (window) send({ type: 'nativeReply', id: requestID, value }); },
            error => { if (window) send({ type: 'nativeReply', id: requestID, error: error.message }); })
          .catch(error => { if (window) fail(error.message); });
      } else if (message.type === 'event') {
        emit(message.channel, message.value);
      } else if (message.type === 'close') {
        window.destroy();
      } else if (message.type === 'fatal') {
        ready = false;
        fail(message.error);
      } else if (message.type === 'ready') {
        ready = true;
        view.load_uri(page);
        for (const opening of openings.splice(0)) send(opening);
      }
      if (window) readMessages(reader, operations);
    } catch (error) { fail(error.message); }
  });
}

function createWindow(args, cwd) {
  const data = new WebKit.WebsiteDataManager({ base_data_directory: profile + '/web-data', base_cache_directory: profile + '/web-cache' });
  const context = WebKit.WebContext.new_with_website_data_manager(data);
  const media = registerResources(context, ui);
  const manager = new WebKit.UserContentManager();
  const [, bytes] = GLib.file_get_contents(ui + '/bridge.js');
  const script = `(() => {${decode.decode(bytes)}\nSinammonBridge.install(${JSON.stringify(token)}, ${JSON.stringify(page)});})()`;
  manager.add_script(WebKit.UserScript.new(script, WebKit.UserContentInjectedFrames.TOP_FRAME,
    WebKit.UserScriptInjectionTime.START, [page], null));
  manager.register_script_message_handler_with_reply('sinammon', null);
  manager.connect('script-message-with-reply-received::sinammon', (_manager, value, reply) => {
    const answer = payload => reply.return_value(JSC.Value.new_string(value.get_context(), JSON.stringify(payload)));
    try {
      const { token: proof, type, args } = JSON.parse(value.to_string());
      if (proof !== token || view.get_uri() !== page || !Array.isArray(args)) throw new Error('Untrusted workspace.');
      if (type === 'call') {
        const id = ++nextID;
        send({ type, id, args });
        pending.set(id, answer);
        return true;
      }
      if (type === 'terminal') send({ type, args });
      else if (type === 'zoom' && Number.isFinite(args[0]) && args[0] >= 0.5 && args[0] <= 2) view.set_zoom_level(args[0]);
      else if (type === 'developer') view.get_settings().set_enable_developer_extras(args[0] === true);
      else if (type === 'clipboard') {
        clipboard().request_text((_clipboard, text) => answer({ value: text || '' }));
        return true;
      }
      answer({});
    } catch (error) { answer({ error: error.message }); }
    return true;
  });

  const [, geometry] = GLib.file_get_contents(root + '/etc/default/window.json');
  const { width, height, minWidth, minHeight, maximized } = JSON.parse(decode.decode(geometry));
  Gtk.Window.set_default_icon_from_file(root + '/share/yhwh/assets/icon.png');
  window = new Gtk.ApplicationWindow({ application, title: 'Sinammon', default_width: width, default_height: height });
  window.set_size_request(minWidth, minHeight);
  if (maximized) window.maximize();
  view = new WebKit.WebView({ web_context: context, user_content_manager: manager });
  view.connect('notify::title', () => {
    if (view.get_uri() !== page) return;
    const title = view.get_title();
    window.set_title(title && title !== 'YHWH' ? title + ' · Sinammon' : 'Sinammon');
  });
  view.connect('decide-policy', (_view, decision, type) => {
    if (type === WebKit.PolicyDecisionType.RESPONSE) return false;
    const uri = decision.get_navigation_action().get_request().get_uri();
    if (type === WebKit.PolicyDecisionType.NAVIGATION_ACTION && (uri === page || uri === 'about:blank')) return false;
    decision.ignore();
    return true;
  });
  view.connect('load-failed', (_view, _event, uri, error) => {
    if (uri === page) fail(error.message);
    return false;
  });
  view.connect('web-process-terminated', () => fail('WebKit stopped. Reopen Sinammon to restart the workspace.'));
  window.add(view);
  window.connect('delete-event', () => {
    if (!binnamon) {
      window.iconify();
      return true;
    }
    if (!ready) return false;
    send({ type: 'quit' });
    return true;
  });
  window.connect('destroy', () => {
    window = null;
    pending.clear();
    stream?.close(null);
  });
  window.show_all();
  const launcher = new Gio.SubprocessLauncher({ flags: Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE });
  launcher.set_cwd(cwd);
  subprocess = launcher.spawnv([node, root + '/src/yhwh-sinammon/app/backend.cjs', ...args]);
  stream = subprocess.get_stdin_pipe();
  const input = new Gio.DataInputStream({ base_stream: subprocess.get_stdout_pipe() });
  readMessages(input, nativeOperations(media));
}

application.connect('command-line', (_app, commandLine) => {
  const args = commandLine.get_arguments().slice(1);
  if (args[0] === '--') args.shift();
  const cwd = commandLine.get_cwd();
  try {
    if (!window) createWindow(args, cwd);
    else {
      window.present();
      const opening = { type: 'open', args, cwd };
      if (ready) send(opening);
      else openings.push(opening);
    }
    return 0;
  } catch (error) {
    if (window) fail(error.message);
    else printerr(error.message);
    return 1;
  }
});

imports.system.exit(application.run(['sinammon', '--', ...ARGV]));

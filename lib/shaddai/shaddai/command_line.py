"""Completion for the workspace's colon prompt."""

from prompt_toolkit.completion import Completer, Completion


def command_source(line):
    typed = line.lstrip()
    return typed[1:] if typed.startswith(":") else line


class CommandCompleter(Completer):
    def __init__(self, names, argument_commands, complete_argument):
        self.names = sorted(names)
        self.argument_commands = argument_commands
        self.complete_argument = complete_argument

    def get_completions(self, document, complete_event):
        before = command_source(document.text_before_cursor).lstrip()
        after = document.text_after_cursor
        command, separator, argument = before.partition(" ")
        if separator and not after:
            yield from self.complete_argument(command, argument)
        if after and (separator or not after.startswith(" ")):
            return
        for name in self.names:
            if name.startswith(before):
                space = " " if name in self.argument_commands and not after else ""
                yield Completion(name + space, start_position=-len(before), display=name)

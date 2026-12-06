# File-manager navigation

- The directory list starts with `..` even when the directory is empty or the filter hides every file. Open that row to go up one directory.
- One plain click opens a file or selects and unfolds a folder. A second consecutive click on that folder or Enter enters it. Use the chevron to fold it again.
- The Files toolbar and command palette switch between icons and a list. Ctrl+1–9 and Alt+1–9 select workspace tabs from Files.
- Ctrl+A selects the visible entries in either view, including children of expanded folders. The `..` navigation row stays unselected. Enter opens the selection. With multiple items selected, each folder or in-app document opens in its own tab, and each attachment uses its usual opener.
- Entering a directory through the file manager selects its first listed entry, excluding the synthetic `..` row, and focuses the file list for keyboard navigation.
- Empty directories keep an empty selection and focus the file list.
- Shell-driven directory changes do not move keyboard focus. A shell confirmation of the current directory preserves the file-manager selection.

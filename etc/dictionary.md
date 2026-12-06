Human Says Nonsense and Super Human Nonsense share one dictionary. The two sites give different ways in. The words you follow lead to the same kernel and the same field definitions.

Run `make dict` in a book checkout. Open its `etc/dict` folder as `/` in YHWH. Open a word and click any word in its definition. Reading shows one sense per line. The editor holds the ordinary text, including the scope suffix.

## Writing a definition

Give each headword one word. Use `[[links]]` to other words in its definition. Keep the kernel sense small and let the surrounding words do the work of a phrase. The kernel can give a word several unmarked senses, one per line.

To give a word a field meaning, keep its kernel lines and append a new definition ending in `@ [scope]`. A field can also introduce words of its own.

```text
# model

[[form]] [[to]] [[show]] [[thing]]
[[rule]] [[from]] [[data]] @ [hns]
[[small]] [[thing]] [[to]] [[study]] @ [my-lab]
```

## Shared scopes

- `shn` covers the study of human nature.
- `nhs` covers teaching and learning.
- `hns` covers computing and AI.
- `nsh` covers the workspace and shell.
- `snh` covers old books and the Bible.
- `hsn` covers the public reader.

These scopes form the standard library. Third-party packages can choose their own scope, such as `my-lab`. Start the scope with a letter or digit and use letters, digits, periods, hyphens, or underscores. A scoped line describes how that group uses the word. It leaves the kernel senses available to the next reader.

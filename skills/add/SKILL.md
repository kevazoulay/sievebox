---
description: "Adds a source that sievebox scripts can read: an API or a database. Use when the user wants to add, connect or set up a source for sievebox."
---

Add this source to sievebox: $ARGUMENTS

Call the tool `door` of the sievebox server with action "guide", and follow what it says. If the tool is deferred, load it first.
Never ask the user for a key, never write one, and never read one: not in the environment, not in a settings file. A door holds only the name of the environment variable that holds the key.
If an API asks each request to name its application, put a fixed header in "headers" of the door. Never put a key there.

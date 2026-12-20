# Candidate shortcut for supported requests only

Check board_list for the intended board, current revision, and any unsaved edits. Stop on pending edits or an ambiguous destination. Keep the saved revision for the write. Never replace the entire board from a compact result.

For a short sequence with implementation notes, submit one diagram on a blank page. Supply frame, participants, workstreams and phases. Each phase has name, messages as [from,to,text] or [from,to,text,true] for replies, and notes in workstream order. Use null for an empty slot. Keep labels brief. Request focus only when the user wants a view.

For a short chain supply steps. For a simple top-down flow supply frame, nodes keyed by ID (strings or {"text":"Valid?","shape":"diamond"}) and edges as [from,to,label]. For a comparison supply columns and rows of cell text. Preserve the original wording.

On stale revision, read the affected content and reconcile. If only focus fails, report the saved revision and avoid replay. Use the existing full drawing guide for unsupported layouts, selection edits, placement on occupied canvases, long labels, or requests to open a board. This shortcut describes an experiment. The production server does not accept these arguments.

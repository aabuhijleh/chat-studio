---------------------------- MODULE StorageMove ----------------------------
(* Moving all videos to another folder, with a crash or a failing disk at any moment.
   Each chat's files are "whole", "part" or "none" in the old and in the new folder.
   The new folder can already hold older videos of a chat, from a time when it was in use. *)
EXTENDS FiniteSets

CONSTANTS
  Chats,
  KeepGoingAfterSwitch, \* Once the new folder is the real one, a failure never undoes the copies
  JoinOlderVideos       \* Older videos in the new folder are joined with the copy, not replaced by it

VARIABLES
  old, new,    \* what each folder holds of each chat
  had,         \* the chats with older videos in the new folder
  older,       \* where those are: "none", "there", "aside", "joined" or "lost"
  real,        \* the folder the app reads: "old" or "new"
  journal,     \* a move is written down
  step,        \* "idle", "copying", "clearing" or "undoing"
  up           \* the app runs

vars == <<old, new, had, older, real, journal, step, up>>

Init ==
  /\ old = [c \in Chats |-> "whole"] /\ new = [c \in Chats |-> "none"]
  /\ had \in SUBSET Chats
  /\ older = [c \in Chats |-> IF c \in had THEN "there" ELSE "none"]
  /\ real = "old" /\ journal = FALSE /\ step = "idle" /\ up = TRUE

YouStartAMove ==
  /\ up /\ step = "idle" /\ ~journal /\ real = "old"
  /\ journal' = TRUE /\ step' = "copying"
  /\ UNCHANGED <<old, new, had, older, real, up>>

(* A copy is made next to its target, together with the older videos.
   Then one rename puts the older ones aside, and a second one puts the copy in place. *)
TheOlderVideosGoAside(c) ==
  /\ up /\ step = "copying" /\ JoinOlderVideos /\ older[c] = "there"
  /\ older' = [older EXCEPT ![c] = "aside"]
  /\ UNCHANGED <<old, new, had, real, journal, step, up>>

AChatIsCopied(c) ==
  /\ up /\ step = "copying" /\ new[c] # "whole"
  /\ JoinOlderVideos => older[c] # "there"
  /\ new' = [new EXCEPT ![c] = "whole"]
  /\ older' = [older EXCEPT ![c] = IF @ = "aside" THEN "joined" ELSE IF @ = "there" THEN "lost" ELSE @]
  /\ UNCHANGED <<old, had, real, journal, step, up>>

TheNewFolderBecomesReal ==
  /\ up /\ step = "copying" /\ \A c \in Chats : new[c] = "whole"
  /\ real' = "new" /\ step' = "clearing"
  /\ UNCHANGED <<old, new, had, older, journal, up>>

AnOldCopyIsDeleted(c) ==
  /\ up /\ step = "clearing" /\ old[c] # "none" /\ new[c] = "whole"
  \* Deleting many files is not one step. A crash can leave part of them.
  /\ \E left \in {"part", "none"} : old' = [old EXCEPT ![c] = left]
  /\ UNCHANGED <<new, had, older, real, journal, step, up>>

TheMoveIsOver ==
  /\ up /\ step = "clearing" /\ \A c \in Chats : old[c] = "none"
  /\ journal' = FALSE /\ step' = "idle"
  /\ UNCHANGED <<old, new, had, older, real, up>>

SomethingFails ==
  /\ up /\ step \in {"copying", "clearing"}
  /\ IF step = "clearing" /\ KeepGoingAfterSwitch
       \* The journal stays, so the next start clears the rest.
       THEN step' = "idle"
       ELSE step' = "undoing"
  /\ UNCHANGED <<old, new, had, older, real, journal, up>>

TheUndoTakesBackACopy(c) ==
  /\ up /\ step = "undoing" /\ old[c] # "none"
  /\ new[c] # "none" \/ older[c] = "aside"
  /\ new' = [new EXCEPT ![c] = "none"]
  /\ older' = [older EXCEPT ![c] = IF @ \in {"aside", "joined"} THEN "there" ELSE @]
  /\ UNCHANGED <<old, had, real, journal, step, up>>

TheUndoIsOver ==
  /\ up /\ step = "undoing"
  /\ \A c \in Chats : old[c] = "none" \/ (new[c] = "none" /\ older[c] # "aside")
  /\ step' = "idle" /\ journal' = FALSE
  /\ UNCHANGED <<old, new, had, older, real, up>>

TheAppDies ==
  /\ up /\ step # "idle"
  /\ up' = FALSE /\ step' = "idle"
  /\ UNCHANGED <<old, new, had, older, real, journal>>

TheAppStarts ==
  /\ ~up /\ up' = TRUE
  /\ step' = IF ~journal THEN "idle" ELSE IF real = "new" THEN "clearing" ELSE "copying"
  /\ UNCHANGED <<old, new, had, older, real, journal>>

Rest == up /\ step = "idle" /\ UNCHANGED vars

Next ==
  \/ YouStartAMove \/ TheNewFolderBecomesReal \/ TheMoveIsOver \/ SomethingFails \/ TheUndoIsOver \/ TheAppDies \/ TheAppStarts \/ Rest
  \/ \E c \in Chats :
       TheOlderVideosGoAside(c) \/ AChatIsCopied(c) \/ AnOldCopyIsDeleted(c) \/ TheUndoTakesBackACopy(c)

Spec == Init /\ [][Next]_vars

TheRealFolderIsComplete == \A c \in Chats : (IF real = "old" THEN old ELSE new)[c] = "whole"

(* Never lost, and back in their place when nothing is going on. *)
OlderVideosAreKept ==
  /\ \A c \in had : older[c] \in {"there", "aside", "joined"}
  /\ (up /\ step = "idle") => \A c \in had : older[c] # "aside"
=============================================================================

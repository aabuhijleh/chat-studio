------------------------------ MODULE ChatRun ------------------------------
(* One chat: you, the server that runs it, and the agent, each at its own pace.
   A message is first saved in the chat, then prepared (its files are read), then handed to the agent's session.
   The agent's "turn ended" waits in a mailbox until the server reads it. *)
EXTENDS Naturals, Sequences

CONSTANTS
  WaitForUnsent,   \* The server does not end a run while a message of yours is still being prepared
  DropSessionOnStop, \* Stop lets go of the session at once, and a new run waits until it is closed
  AskIfIdle,       \* Before it ends a run, the server asks the session whether it is idle right now
  MaxMessages

VARIABLES
  run,        \* 0 when no run is on, otherwise its number
  hold,       \* "none", "paused" or "driving"
  saved,      \* messages you sent in this chat
  preparing,  \* messages saved but not handed over yet
  unread,     \* messages the session holds and the agent has not finished
  session,    \* "none", "open" or "interrupting"
  mail,       \* what the agent said that the server has not read: the run it belonged to
  owner,      \* the run the session works for
  tool,       \* "idle", "gate" or "acting"
  ended,      \* how the last run ended
  lost,       \* a message that no agent will ever read
  broken,     \* a new run's work was cut off by an old stop
  slipped     \* an action began while you held the agent

vars == <<run, hold, saved, preparing, unread, session, mail, owner, tool, ended, lost, broken, slipped>>

Init ==
  /\ run = 0 /\ hold = "none" /\ saved = 0 /\ preparing = 0 /\ unread = 0
  /\ session = "none" /\ mail = <<>> /\ owner = 0 /\ tool = "idle"
  /\ ended = "never" /\ lost = FALSE /\ broken = FALSE /\ slipped = FALSE

NextRun == saved + 1

YouSendAMessage ==
  /\ saved < MaxMessages
  /\ saved' = saved + 1
  /\ preparing' = preparing + 1
  /\ run' = IF run = 0 THEN NextRun ELSE run
  /\ hold' = IF hold = "paused" THEN "none" ELSE hold
  /\ UNCHANGED <<unread, session, mail, owner, tool, ended, lost, broken, slipped>>

(* A run's first message opens the session. Later ones join it. *)
TheServerHandsItOver ==
  /\ preparing > 0
  \* A message left over from a stopped run stays here until your next one starts a run.
  /\ (run # 0 \/ ended = "done")
  /\ IF run = 0
       THEN /\ lost' = TRUE
            /\ preparing' = preparing - 1
            /\ UNCHANGED <<unread, session, owner, broken>>
       ELSE /\ DropSessionOnStop => session # "interrupting"
            /\ preparing' = preparing - 1
            /\ unread' = unread + 1
            /\ owner' = run
            /\ session' = IF session = "none" THEN "open" ELSE session
            /\ UNCHANGED <<lost, broken>>
  /\ UNCHANGED <<run, hold, saved, mail, tool, ended, slipped>>

TheAgentReachesForATool ==
  /\ session = "open" /\ unread > 0 /\ tool = "idle" /\ owner = run /\ run # 0
  /\ tool' = "gate"
  /\ UNCHANGED <<run, hold, saved, preparing, unread, session, mail, owner, ended, lost, broken, slipped>>

TheToolGoesAhead ==
  /\ tool = "gate" /\ hold = "none" /\ run # 0
  /\ tool' = "acting"
  /\ slipped' = (slipped \/ hold # "none")
  /\ UNCHANGED <<run, hold, saved, preparing, unread, session, mail, owner, ended, lost, broken>>

TheToolIsDone ==
  /\ tool = "acting"
  /\ tool' = "idle"
  /\ UNCHANGED <<run, hold, saved, preparing, unread, session, mail, owner, ended, lost, broken, slipped>>

(* The agent has finished every message it holds, and says so. *)
TheAgentFinishes ==
  /\ session = "open" /\ unread > 0 /\ tool = "idle"
  /\ unread' = 0
  /\ mail' = Append(mail, owner)
  /\ UNCHANGED <<run, hold, saved, preparing, session, owner, tool, ended, lost, broken, slipped>>

TheServerHearsTheEnd ==
  /\ mail # <<>>
  /\ mail' = Tail(mail)
  /\ LET over == /\ run # 0
                 /\ hold # "driving"
                 /\ Head(mail) = run
                 /\ (AskIfIdle => unread = 0)
                 /\ (WaitForUnsent => preparing = 0)
     IN IF over
          THEN /\ run' = 0 /\ hold' = "none" /\ ended' = "done"
               /\ lost' = (lost \/ unread > 0)
          ELSE UNCHANGED <<run, hold, ended, lost>>
  /\ UNCHANGED <<saved, preparing, unread, session, owner, tool, broken, slipped>>

(* After a hand-back, or once a late message is delivered, the server looks again. *)
TheServerLooksAgain ==
  /\ run # 0 /\ mail = <<>> /\ hold # "driving" /\ session = "open" /\ unread = 0 /\ preparing = 0 /\ owner = run /\ tool = "idle"
  /\ run' = 0 /\ hold' = "none" /\ ended' = "done"
  /\ UNCHANGED <<saved, preparing, unread, session, mail, owner, tool, lost, broken, slipped>>

YouPause    == run # 0 /\ hold = "none" /\ hold' = "paused" /\ UNCHANGED <<run, saved, preparing, unread, session, mail, owner, tool, ended, lost, broken, slipped>>
YouResume   == run # 0 /\ hold = "paused" /\ hold' = "none" /\ UNCHANGED <<run, saved, preparing, unread, session, mail, owner, tool, ended, lost, broken, slipped>>
YouTakeOver == run # 0 /\ hold # "driving" /\ hold' = "driving" /\ UNCHANGED <<run, saved, preparing, unread, session, mail, owner, tool, ended, lost, broken, slipped>>
YouHandBack == run # 0 /\ hold = "driving" /\ hold' = "none" /\ UNCHANGED <<run, saved, preparing, unread, session, mail, owner, tool, ended, lost, broken, slipped>>

YouStop ==
  /\ run # 0
  /\ run' = 0 /\ hold' = "none" /\ ended' = "stopped" /\ tool' = "idle"
  /\ session' = IF session = "open" THEN "interrupting" ELSE session
  \* What was not handed over yet goes along with your next message.
  /\ UNCHANGED <<saved, preparing, unread, mail, owner, lost, broken, slipped>>

TheOldSessionCloses ==
  /\ session = "interrupting"
  /\ broken' = (broken \/ (run # 0 /\ owner = run))
  /\ session' = "none" /\ unread' = 0
  /\ mail' = IF DropSessionOnStop THEN <<>> ELSE mail
  /\ UNCHANGED <<run, hold, saved, preparing, owner, tool, ended, lost, slipped>>

(* All is quiet. A message left from a stopped run waits for the next one. *)
Rest == run = 0 /\ mail = <<>> /\ session # "interrupting" /\ saved = MaxMessages /\ UNCHANGED vars

Next ==
  \/ YouSendAMessage \/ TheServerHandsItOver \/ TheAgentReachesForATool \/ TheToolGoesAhead \/ TheToolIsDone
  \/ TheAgentFinishes \/ TheServerHearsTheEnd \/ TheServerLooksAgain
  \/ YouPause \/ YouResume \/ YouTakeOver \/ YouHandBack \/ YouStop \/ TheOldSessionCloses \/ Rest

Spec == Init /\ [][Next]_vars

EveryMessageIsRead == ~lost
AStopNeverCutsOffTheNextRun == ~broken
NothingMovesWhileYouHoldIt == ~slipped
HoldNeedsARun == run = 0 => hold = "none"
=============================================================================

------------------------ MODULE CommunityParticipation ------------------------
EXTENDS Naturals, FiniteSets, TLC
CONSTANT Days
VARIABLES mode, joinOpt, readOpt, goal, scope, revision, quote, member, day,
          used, sent, pending, confirmed, lastSend, structured, fresh, verified,
          seen, stored, lastRead
Vars==<<mode,joinOpt,readOpt,goal,scope,revision,quote,member,day,used,sent,pending,confirmed,lastSend,structured,fresh,verified,seen,stored,lastRead>>
J==<<day,used,sent,pending,confirmed,lastSend>>
R==<<structured,fresh,verified,seen,stored,lastRead>>
P==<<joinOpt,readOpt,goal,scope,revision,quote,member>>
Init==
 /\ mode \in {"join","read"}
 /\ joinOpt=FALSE /\ readOpt=FALSE /\ goal=TRUE /\ scope=TRUE /\ revision=TRUE /\ quote=TRUE /\ member=FALSE
 /\ day=0 /\ used={} /\ sent={} /\ pending=2 /\ confirmed={} /\ lastSend=FALSE
 /\ structured=TRUE /\ fresh=TRUE /\ verified=TRUE /\ seen=FALSE /\ stored=0 /\ lastRead=FALSE
JoinAllowed==joinOpt /\ goal /\ scope /\ revision /\ quote /\ ~member
ReadAllowed==readOpt /\ goal /\ scope /\ revision /\ quote /\ member
Environment==
 /\ joinOpt'\in BOOLEAN /\ readOpt'\in BOOLEAN /\ goal'\in BOOLEAN /\ scope'\in BOOLEAN
 /\ revision'\in BOOLEAN /\ quote'\in BOOLEAN /\ member'\in BOOLEAN
 /\ lastSend'=FALSE /\ lastRead'=FALSE
 /\ UNCHANGED <<day,used,sent,pending,confirmed,structured,fresh,verified,seen,stored>>
Advance==
 /\ day'\in Days /\ day'>=day /\ lastSend'=FALSE
 /\ UNCHANGED <<used,sent,pending,confirmed,P>>
Reserve==
 /\ JoinAllowed /\ pending=2 /\ day\notin used
 /\ used'=used\cup{day} /\ pending'=day /\ lastSend'=FALSE
 /\ UNCHANGED <<day,sent,confirmed,P>>
Dispatch==
 /\ JoinAllowed /\ pending=day /\ pending\notin sent
 /\ sent'=sent\cup{pending} /\ lastSend'=TRUE
 /\ UNCHANGED <<day,used,pending,confirmed,P>>
Reconcile(exact)==
 /\ exact /\ pending\in sent
 /\ confirmed'=confirmed\cup{pending} /\ pending'=2 /\ lastSend'=FALSE
 /\ UNCHANGED <<day,used,sent,P>>
Cancel==
 /\ pending#2 /\ pending\notin sent
 /\ pending'=2 /\ lastSend'=FALSE /\ UNCHANGED <<day,used,sent,confirmed,P>>
JoinStep==
 /\ mode="join"
 /\ (Advance \/ Reserve \/ Dispatch \/ Cancel \/ (\E exact\in BOOLEAN:Reconcile(exact)))
 /\ UNCHANGED <<mode,R>>
EvidenceEnvironment==
 /\ structured'\in BOOLEAN /\ fresh'\in BOOLEAN /\ verified'\in BOOLEAN /\ lastRead'=FALSE
 /\ UNCHANGED <<P,seen,stored>>
Remember==
 /\ ReadAllowed /\ structured /\ fresh /\ verified /\ ~seen
 /\ seen'=TRUE /\ stored'=stored+1 /\ lastRead'=TRUE
 /\ UNCHANGED <<P,structured,fresh,verified>>
ReadStep==
 /\ mode="read" /\ (EvidenceEnvironment \/ Remember) /\ UNCHANGED <<mode,J>>
Next==JoinStep \/ ReadStep \/ (Environment /\ UNCHANGED mode)
Spec==Init /\ [][Next]_Vars
\* P-COMMUNITYRUNTIME-01 and P-COMMUNITYRUNTIME-02: exact current opt-in and one reservation/send per day.
JoinSafety==lastSend=>JoinAllowed /\ pending=day /\ pending\in sent
ReceiptSafety==confirmed\subseteq sent /\ sent\subseteq used /\ Cardinality(sent)<=Cardinality(used)
\* P-COMMUNITYRUNTIME-03: only the fresh independently verified structured fact is stored once.
ClaimSafety== /\ (lastRead=>ReadAllowed /\ structured /\ fresh /\ verified)
              /\ stored<=1 /\ (seen=TRUE <=> stored=1)
================================================================================

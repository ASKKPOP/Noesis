---------------------------- MODULE GoogleSignin ----------------------------
(* Google sign-in → Portal account (grid/src/api/portal/google-signin.ts).
   P-GOOGLE-02: one account per verified email; signing in again never makes a second one,
                and an account that existed (email sign-up) is linked, not duplicated.
   P-GOOGLE-03: every account this path touches is a person's (kind "human").
   P-GOOGLE-04: a refused token (bad signature, unverified email, wrong audience...) changes
                nothing: no account, no session.
   A token is good(e) — passes every check for email e — or bad. Accounts map email -> DID;
   a DID is an abstract number, the kind is recorded beside it. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Emails, MaxDids

VARIABLES acct, kind, nextDid, session

vars == <<acct, kind, nextDid, session>>

Tokens == [type : {"good"}, email : Emails] \cup [type : {"bad"}]

TypeOK ==
    /\ acct \in [Emails -> 0..MaxDids]          \* 0 = no account
    /\ kind \in [1..MaxDids -> {"none", "human"}]
    /\ nextDid \in 1..(MaxDids + 1)
    /\ session \in (0..MaxDids)

Init ==
    /\ acct = [e \in Emails |-> 0]
    /\ kind = [d \in 1..MaxDids |-> "none"]
    /\ nextDid = 1
    /\ session = 0

\* An email sign-up made before (the existing info@askkpop.com account).
EmailSignUp(e) ==
    /\ acct[e] = 0 /\ nextDid <= MaxDids
    /\ acct' = [acct EXCEPT ![e] = nextDid]
    /\ kind' = [kind EXCEPT ![nextDid] = "human"]
    /\ nextDid' = nextDid + 1
    /\ UNCHANGED session

GoogleSignIn(t) ==
    IF t.type = "bad"
    THEN UNCHANGED vars                           \* refused: nothing changes
    ELSE IF acct[t.email] # 0
         THEN /\ session' = acct[t.email]           \* linked
              /\ UNCHANGED <<acct, kind, nextDid>>
         ELSE /\ nextDid <= MaxDids
              /\ acct' = [acct EXCEPT ![t.email] = nextDid]
              /\ kind' = [kind EXCEPT ![nextDid] = "human"]
              /\ nextDid' = nextDid + 1
              /\ session' = nextDid

Next == (\E e \in Emails : EmailSignUp(e)) \/ (\E t \in Tokens : GoogleSignIn(t))

Spec == Init /\ [][Next]_vars

\* P-GOOGLE-02: no two emails share a DID (one account each).
OneAccountPerEmail ==
    \A e1, e2 \in Emails : (e1 # e2 /\ acct[e1] # 0) => acct[e1] # acct[e2]

\* P-GOOGLE-03: every account is a person's.
OnlyPersons == \A e \in Emails : acct[e] # 0 => kind[acct[e]] = "human"

\* A session is always some email's account.
SessionIsAnAccount == session # 0 => \E e \in Emails : acct[e] = session

\* P-GOOGLE-04: a bad token is a stutter step.
BadTokenChangesNothing == [][\A t \in Tokens : (t.type = "bad" /\ GoogleSignIn(t)) => UNCHANGED vars]_vars

\* P-GOOGLE-02 over time: once an email has an account, it keeps the same DID.
AccountsStable == [][\A e \in Emails : acct[e] # 0 => acct'[e] = acct[e]]_vars
=============================================================================

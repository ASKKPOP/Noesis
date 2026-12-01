---------------------------- MODULE FetchRedirects ----------------------------
(* brain/src/noesis_brain/aau/fetcher.py _get_following (2026-12-01). Each response may redirect to
   any target, public or not; the fetcher follows by hand, checking every hop, at most MaxRedirects.
   P-FETCH-02: every request the fetcher makes goes to an allowed (public) target, and it makes at
   most MaxRedirects + 1 requests. *)
EXTENDS Naturals, Sequences

CONSTANTS Targets, Allowed, MaxRedirects     \* Allowed \subseteq Targets

VARIABLES asked, current, done

vars == <<asked, current, done>>

Init == \E t \in Allowed : asked = <<t>> /\ current = t /\ done = FALSE

\* the server answers the current request with a redirect to some target, or a final response
Redirect(nxt) ==
    /\ ~done
    /\ IF nxt \notin Allowed \/ Len(asked) > MaxRedirects
       THEN done' = TRUE /\ UNCHANGED <<asked, current>>          \* refused: no request made
       ELSE asked' = Append(asked, nxt) /\ current' = nxt /\ UNCHANGED done
Final == ~done /\ done' = TRUE /\ UNCHANGED <<asked, current>>
Stop == done /\ UNCHANGED vars

Next == (\E t \in Targets : Redirect(t)) \/ Final \/ Stop
Spec == Init /\ [][Next]_vars

OnlyAllowed == \A i \in 1..Len(asked) : asked[i] \in Allowed
Bounded == Len(asked) <= MaxRedirects + 1
=============================================================================

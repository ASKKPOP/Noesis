----------------------------- MODULE SystemSettings -----------------------------
(* D-SITE-03 system settings and each system user's preferences (2026-12-06): P-SYSSET-01, -02,
   -03, -04. grid/src/operator-services/settings.ts (SYSTEM_SETTINGS, parseSettingsPatch,
   changedKeys, parsePreferences), grid/src/api/operator/operator-services.ts (the settings and
   preferences routes).

   Callers: super users (a GRID_OPERATOR_DIDS grant) and added system users. A settings PUT carries
   a patch: each registry key given a valid value, a too-long value (Bad), or an unknown key.
   Only a super user's PUT is taken; a patch with an unknown key or a bad value is refused whole;
   a patch that changes no value writes nothing; any other is merged, stamped with who, and appends
   one operator.system_settings_changed. A preferences PUT replaces only the caller's own row.

   Able to fail: NoSuperCheck = TRUE breaks OnlySuperWrites; PartialWrite = TRUE (a refused patch
   keeps its valid keys) breaks RefusedWritesNothing; EventOnNoop = TRUE breaks OneEventPerChange;
   SharedPrefs = TRUE (a preferences PUT writes every operator's row) breaks PrefsOwn (each alone). *)
EXTENDS Naturals, FiniteSets

CONSTANTS Supers, Added, SKeys, Vals, Bad, Zones, None, NoSuperCheck, PartialWrite, EventOnNoop, SharedPrefs

Callers == Supers \cup Added
Default == CHOOSE v \in Vals : TRUE

VARIABLES settings, \* per registry key: its value
          by,       \* who changed them last, or None
          events,   \* operator.system_settings_changed entries
          changes,  \* ghost: PUTs that changed a value
          refusedWrote, \* ghost: a refused PUT changed something
          prefs,    \* per operator: the time zone chosen (None: the default)
          prefsBy   \* ghost, per operator: who wrote that row last

vars == <<settings, by, events, changes, refusedWrote, prefs, prefsBy>>

(* A patch: for each registry key, absent (None), a valid value or Bad; and whether it names an
   unknown key. *)
Patches == [k : [SKeys -> Vals \cup {Bad, None}], unknown : BOOLEAN]

TypeOK ==
    /\ settings \in [SKeys -> Vals] /\ by \in Callers \cup {None}
    /\ events \in Nat /\ changes \in Nat /\ refusedWrote \in BOOLEAN
    /\ prefs \in [Callers -> Zones \cup {None}] /\ prefsBy \in [Callers -> Callers \cup {None}]

Init ==
    /\ settings = [k \in SKeys |-> Default] /\ by = None /\ events = 0 /\ changes = 0
    /\ refusedWrote = FALSE /\ prefs = [c \in Callers |-> None] /\ prefsBy = [c \in Callers |-> None]

(* parseSettingsPatch: P-SYSSET-01. *)
Valid(p) == ~p.unknown /\ \A k \in SKeys : p.k[k] # Bad
Merged(p) == [k \in SKeys |-> IF p.k[k] \in Vals THEN p.k[k] ELSE settings[k]]

PutSettings(c, p) ==
    /\ IF (c \notin Supers /\ ~NoSuperCheck) THEN UNCHANGED <<settings, by, events, changes, refusedWrote>>
       ELSE IF ~Valid(p) THEN
           IF PartialWrite /\ Merged(p) # settings
           THEN /\ settings' = Merged(p) /\ refusedWrote' = TRUE
                /\ UNCHANGED <<by, events, changes>>
           ELSE UNCHANGED <<settings, by, events, changes, refusedWrote>>
       ELSE IF Merged(p) = settings THEN
           /\ events' = IF EventOnNoop THEN events + 1 ELSE events
           /\ UNCHANGED <<settings, by, changes, refusedWrote>>
       ELSE /\ settings' = Merged(p) /\ by' = c /\ events' = events + 1 /\ changes' = changes + 1
            /\ UNCHANGED refusedWrote
    /\ UNCHANGED <<prefs, prefsBy>>

PutPrefs(c, z) ==
    /\ prefs' = IF SharedPrefs THEN [o \in Callers |-> z] ELSE [prefs EXCEPT ![c] = z]
    /\ prefsBy' = IF SharedPrefs THEN [o \in Callers |-> c] ELSE [prefsBy EXCEPT ![c] = c]
    /\ UNCHANGED <<settings, by, events, changes, refusedWrote>>

Next ==
    \/ \E c \in Callers, p \in Patches : PutSettings(c, p)
    \/ \E c \in Callers, z \in Zones : PutPrefs(c, z)

Spec == Init /\ [][Next]_vars

(* The bound on changes (state constraint). *)
Bounded == events <= 3

(* P-SYSSET-01: every stored value is one the registry accepts (Bad never stored). *)
ValuesValid == \A k \in SKeys : settings[k] \in Vals

(* P-SYSSET-02: only a super user ever changed the system settings. *)
OnlySuperWrites == by \in Supers \cup {None}

(* P-SYSSET-01: a refused PUT writes nothing. *)
RefusedWritesNothing == ~refusedWrote

(* P-SYSSET-03: exactly one event per PUT that changed a value; none for a no-op. *)
OneEventPerChange == events = changes

(* P-SYSSET-04: each operator's preferences row is written only by that operator. *)
PrefsOwn == \A c \in Callers : prefsBy[c] \in {c, None}
=============================================================================

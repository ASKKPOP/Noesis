---- MODULE ChatDiscussion ----
EXTENDS Naturals, Sequences, FiniteSets
CONSTANT MaxMessages

VARIABLES latest, waiting, wireValid, shown, oversized, selections
vars == <<latest, waiting, wireValid, shown, oversized, selections>>

Offered == {"keep", "change"}
Answers == Offered \union {"other"}
Parse(valid) == IF valid THEN Offered ELSE {}
CanSelect(source, answer) == source = latest /\ ~waiting /\ answer \in shown
HistoryLimit == 4000
Question == "Which option?"
History(large) ==
    [question |-> Question, choices |-> Offered,
     length |-> IF large THEN HistoryLimit ELSE 800]

Init == /\ latest = 0
        /\ waiting = FALSE
        /\ wireValid = FALSE
        /\ shown = {}
        /\ oversized = FALSE
        /\ selections = <<>>

Present ==
    /\ latest < MaxMessages /\ (latest = 0 \/ waiting)
    /\ \E valid \in BOOLEAN, large \in BOOLEAN :
        /\ latest' = latest + 1
        /\ waiting' = FALSE
        /\ wireValid' = valid
        /\ shown' = Parse(valid)
        /\ oversized' = large
    /\ UNCHANGED selections

Choose ==
    \E source \in 0..MaxMessages, answer \in Answers :
        /\ CanSelect(source, answer)
        /\ waiting' = TRUE
        /\ selections' = Append(selections,
             [source |-> source, active |-> latest, busy |-> waiting,
              valid |-> wireValid, answer |-> answer,
              history |-> History(oversized)])
        /\ UNCHANGED <<latest, wireValid, shown, oversized>>

Next == Present \/ Choose \/ UNCHANGED vars
Spec == Init /\ [][Next]_vars
TypeOK == /\ latest \in 0..MaxMessages
          /\ waiting \in BOOLEAN /\ wireValid \in BOOLEAN
          /\ oversized \in BOOLEAN
          /\ shown \subseteq Answers
          /\ Len(selections) <= MaxMessages

\* P-CHATDISCUSS-01: show exactly the choices from a validated record.
ExactDisplay == shown = (IF wireValid THEN Offered ELSE {})

\* P-CHATDISCUSS-02: each recorded choice was enabled when clicked, once per card.
ChoicesWereCurrent ==
    \A i \in 1..Len(selections) :
        LET s == selections[i] IN
            /\ s.source = s.active /\ s.valid /\ ~s.busy /\ s.answer \in Offered
            /\ \A j \in 1..(i - 1) : selections[j].source # s.source

\* P-CHATDISCUSS-04: the selected answer retains its context within the request budget.
SelectionHistoryFits ==
    \A i \in 1..Len(selections) :
        LET past == selections[i].history IN
            /\ past.question = Question
            /\ past.choices = Offered
            /\ past.length <= HistoryLimit
====

----------------------------- MODULE LocalReads -----------------------------
(* The Rust Brain's read routes for the Mac app (port piece P1, D-V3-42).
   brain-rs/server/src/http.rs   handle, memory_limit, query_get
   brain-rs/server/src/store.rs  Databases::open, recent_memories, wiki_pages_by_category
   Another writer (the Python Brain, before or after this one runs) adds memories at any
   time; the Brain may be (re)started at any time; requests of every kind arrive and are
   answered one by one.
   P-LOCALRS-01: 200 only with the exact secret on a known route and method; routing first.
   P-LOCALRS-02: a memory page is the newest min(L, n), newest first.
   P-LOCALRS-03: a wiki answer holds exactly the asked category's pages; unknown -> 400.
   P-LOCALRS-05: starting the Brain on a folder never changes a stored row. *)
EXTENDS Integers, Sequences, FiniteSets

CONSTANTS Times, MaxMems, MaxArrivals

\* The wiki: three categories, four pages (pages do not change in this model).
ReadCategories == {"concept", "place", "research"}
Pages == {[cat |-> "concept", title |-> "a"], [cat |-> "concept", title |-> "b"], [cat |-> "place", title |-> "c"], [cat |-> "research", title |-> "d"]}

\* A limit as read by Python's int(): a number, or unreadable (ok = FALSE).
LimitInputs == {[ok |-> TRUE, n |-> v] : v \in {-3, 0, 1, 2, 300}} \cup {[ok |-> FALSE, n |-> 0]}
Paths == {"state", "memory", "wiki", "other"}
Methods == {"GET", "POST"}
CatInputs == {"concept", "place", "research", "", "unknown"}

\* The limit matters only to the memory route, the category only to the wiki route.
NoLimit == [ok |-> FALSE, n |-> 0]
Request ==
    {[path |-> "memory", method |-> m, secret |-> k, limit |-> l, cat |-> ""] : m \in Methods, k \in BOOLEAN, l \in LimitInputs}
    \cup {[path |-> "wiki", method |-> m, secret |-> k, limit |-> NoLimit, cat |-> c] : m \in Methods, k \in BOOLEAN, c \in CatInputs}
    \cup {[path |-> p, method |-> m, secret |-> k, limit |-> NoLimit, cat |-> ""] : p \in {"state", "other"}, m \in Methods, k \in BOOLEAN}

VARIABLES
    mems,        \* stored memories, as their timestamps, in insertion order
    atStart,     \* the rows present when the Brain last (re)started
    queue,       \* requests waiting for an answer
    arrivals     \* requests so far (bounds the model)

vars == <<mems, atStart, queue, arrivals>>

Min(a, b) == IF a < b THEN a ELSE b
Max(a, b) == IF a > b THEN a ELSE b

\* memory_limit: Python's int(), 50 when absent or unreadable, held to 1..200
Clamp(l) == LET n == IF l.ok THEN l.n ELSE 50 IN Max(1, Min(n, 200))

\* ORDER BY created_at DESC LIMIT k, built by taking the newest remaining one k times.
RECURSIVE Newest(_, _)
Newest(s, k) ==
    IF k = 0 \/ s = <<>> THEN <<>>
    ELSE LET i == CHOOSE i \in 1..Len(s) : \A j \in 1..Len(s) : s[j] <= s[i]
             rest == [j \in 1..(Len(s) - 1) |-> IF j < i THEN s[j] ELSE s[j + 1]]
         IN <<s[i]>> \o Newest(rest, k - 1)

Count(s, x) == Cardinality({i \in 1..Len(s) : s[i] = x})

\* handle(): routing, then the method, then the secret, then the route.
Respond(r) ==
    IF r.path = "other" THEN [status |-> 404, page |-> <<>>, pages |-> {}]
    ELSE IF r.method # "GET" THEN [status |-> 405, page |-> <<>>, pages |-> {}]
    ELSE IF ~r.secret THEN [status |-> 401, page |-> <<>>, pages |-> {}]
    ELSE IF r.path = "memory" THEN [status |-> 200, page |-> Newest(mems, Clamp(r.limit)), pages |-> {}]
    ELSE IF r.path = "wiki" /\ r.cat # "" /\ r.cat \notin ReadCategories THEN [status |-> 400, page |-> <<>>, pages |-> {}]
    ELSE IF r.path = "wiki"
         THEN LET selected == IF r.cat = "" THEN Pages ELSE {p \in Pages : p.cat = r.cat}
              IN IF \A p \in selected : p.cat \in ReadCategories
                 THEN [status |-> 200, page |-> <<>>, pages |-> selected]
                 ELSE [status |-> 500, page |-> <<>>, pages |-> {}]
    ELSE [status |-> 200, page |-> <<>>, pages |-> {}]

TypeOK ==
    /\ mems \in Seq(Times) /\ Len(mems) <= MaxMems
    /\ atStart \in Seq(Times)
    /\ queue \in Seq(Request) /\ arrivals \in 0..MaxArrivals

Init == mems = <<>> /\ atStart = <<>> /\ queue = <<>> /\ arrivals = 0

\* Another program stores a memory.
Write(t) == Len(mems) < MaxMems /\ mems' = Append(mems, t) /\ UNCHANGED <<atStart, queue, arrivals>>

\* Databases::open: create what is missing; existing rows stay as they are.
Start == atStart' = mems /\ UNCHANGED <<mems, queue, arrivals>>

Arrive(r) == arrivals < MaxArrivals /\ Len(queue) < 2
    /\ queue' = Append(queue, r) /\ arrivals' = arrivals + 1 /\ UNCHANGED <<mems, atStart>>

\* handle() answers the oldest waiting request. The Brain does not write.
Answer == queue # <<>> /\ queue' = Tail(queue) /\ UNCHANGED <<mems, atStart, arrivals>>

Next == \/ \E t \in Times : Write(t)
        \/ Start
        \/ \E r \in Request : Arrive(r)
        \/ Answer

Spec == Init /\ [][Next]_vars /\ WF_vars(Answer)

\* Each answer, checked when it is given (r: the request, a: the answer, mems: what is stored).
AnswerOK(r, a) ==
    \* P-LOCALRS-01
    /\ a.status = 200 => r.secret /\ r.path # "other" /\ r.method = "GET"
    /\ r.path = "other" => a.status = 404
    /\ (r.path # "other" /\ r.method # "GET") => a.status = 405
    \* P-LOCALRS-02
    /\ (a.status = 200 /\ r.path = "memory") =>
         /\ Len(a.page) = Min(Clamp(r.limit), Len(mems)) /\ Len(a.page) <= 200
         /\ \A i \in 1..(Len(a.page) - 1) : a.page[i] >= a.page[i + 1]
         /\ \A x \in Times : Count(a.page, x) <= Count(mems, x)
         /\ \A x \in Times : Count(a.page, x) < Count(mems, x) => \A i \in 1..Len(a.page) : a.page[i] >= x
    \* P-LOCALRS-03
    /\ (r.secret /\ r.method = "GET" /\ r.path = "wiki" /\ r.cat # "unknown") =>
         /\ a.status = 200
         /\ a.pages = (IF r.cat = "" THEN Pages ELSE {p \in Pages : p.cat = r.cat})
    /\ a.status = 400 => r.path = "wiki" /\ r.cat = "unknown"

AnswersAreRight == [][Answer => AnswerOK(Head(queue), Respond(Head(queue)))]_vars
\* P-LOCALRS-05: what was stored when the Brain started is still stored, unchanged, in place.
StartKeepsRows == SubSeq(mems, 1, Len(atStart)) = atStart
\* Every request is answered.
AllAnswered == <>[](queue = <<>>)
=============================================================================

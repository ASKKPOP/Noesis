-------------------------- MODULE GenesisReference --------------------------
EXTENDS Integers, Sequences, TLC

CONSTANTS Grids, Ids, MaxLimit, MaxOffset, MaxCivicRows
VARIABLES request, reply
vars == <<request, reply>>

Genesis == "genesis"
Reference == "genesis-battery-sources-2026-12-13"
CivicRows == [i \in 1..MaxCivicRows |-> ToString(i)]

TakePage(rows, limit, offset) ==
    LET end == IF offset + limit < Len(rows) THEN offset + limit ELSE Len(rows)
    IN SubSeq(rows, offset + 1, end)

DetailRequests == [kind : {"detail"}, grid : Grids, id : Ids]
PageRequests == [kind : {"page"}, grid : Grids, titleMatches : BOOLEAN, topicMatches : BOOLEAN,
                 categoryMatches : BOOLEAN, limit : 1..MaxLimit, offset : 0..MaxOffset]

ReferenceMatches(req) == req.grid = Genesis /\ (req.titleMatches \/ req.topicMatches) /\ req.categoryMatches

Detail(req) == IF req.grid = Genesis /\ req.id = Reference THEN <<Reference>> ELSE <<>>

Page(req) ==
    IF ~ReferenceMatches(req) THEN TakePage(CivicRows, req.limit, req.offset)
    ELSE IF req.offset = 0 THEN <<Reference>> \o TakePage(CivicRows, req.limit - 1, 0)
    ELSE TakePage(CivicRows, req.limit, req.offset - 1)

Init == /\ request = [kind |-> "idle"] /\ reply = <<>>

ReadDetail(req) == /\ request' = req /\ reply' = Detail(req)
ReadPage(req) == /\ request' = req /\ reply' = Page(req)
Next == (\E req \in DetailRequests : ReadDetail(req))
        \/ (\E req \in PageRequests : ReadPage(req))

Spec == Init /\ [][Next]_vars

TypeOK == /\ CASE request.kind = "detail" -> request \in DetailRequests
                [] request.kind = "page" -> request \in PageRequests
                [] OTHER -> request = [kind |-> "idle"]
          /\ Len(reply) <= MaxLimit

\* P-GENREF-01
ExactGridAndId ==
    IF request.kind = "detail" THEN
        (reply = <<Reference>>) <=> (request.grid = Genesis /\ request.id = Reference)
    ELSE TRUE

\* P-GENREF-02
PreservesCombinedPages ==
    IF request.kind = "page" THEN
        LET rows == IF ReferenceMatches(request) THEN <<Reference>> \o CivicRows ELSE CivicRows
        IN reply = TakePage(rows, request.limit, request.offset)
    ELSE TRUE

\* P-GENREF-03
FindsReferenceByTitleOrTopic ==
    IF request.kind = "page" THEN
        IF request.offset = 0 THEN
            (IF Len(reply) > 0 THEN reply[1] = Reference ELSE FALSE) <=>
                (request.grid = Genesis /\ request.categoryMatches /\ (request.titleMatches \/ request.topicMatches))
        ELSE TRUE
    ELSE TRUE
=============================================================================

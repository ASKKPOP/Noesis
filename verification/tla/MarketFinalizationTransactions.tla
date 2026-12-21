---------------------- MODULE MarketFinalizationTransactions ----------------------
EXTENDS Integers,FiniteSets
CONSTANT Amount, Fee, Zone
(* P-MKTCAS-01 / P-MKTCAS-02: reviewed exact own held sale, standing, receipt and one money/freeze effect.
   P-TYPEBFINAL-01 / P-TYPEBFINAL-02: separate prospective sponsor, exact mature Portal and Polis approval;
   the ceremony finalizes only once and cannot issue a Civic-DID itself. *)
VARIABLES status,confirmed,version,marketReceipts,sellerPaid,treasury,escrow,investigation,marketAuthorized,ceremony,portal,polis,standing,finalizationReceipt,finalAuthorized,civicIssued
vars == <<status,confirmed,version,marketReceipts,sellerPaid,treasury,escrow,investigation,marketAuthorized,ceremony,portal,polis,standing,finalizationReceipt,finalAuthorized,civicIssued>>
Parties == {"buyer","seller"}
Init == /\ status="held" /\ confirmed={} /\ version=0 /\ marketReceipts={} /\ sellerPaid=0 /\ treasury=0 /\ escrow=Amount
        /\ investigation=FALSE /\ marketAuthorized=TRUE /\ ceremony="waiting" /\ portal=FALSE /\ polis=FALSE /\ standing=TRUE
        /\ finalizationReceipt=FALSE /\ finalAuthorized=TRUE /\ civicIssued=FALSE
AuthorizeMarket(p,owns,active,exact) == p\in Parties /\ owns /\ active /\ exact /\ status="held"
Confirm(p,owns,active,observed,commit) ==
    /\ AuthorizeMarket(p,owns,active,observed=version) /\ p\notin confirmed /\ commit
    /\ confirmed'=confirmed\cup{p} /\ version'=version+1 /\ marketReceipts'=marketReceipts\cup{p}
    /\ status'=IF confirmed'=Parties THEN "settled" ELSE "held"
    /\ sellerPaid'=IF status'="settled" THEN Amount-Fee-Zone ELSE sellerPaid
    /\ treasury'=IF status'="settled" THEN Fee+Zone ELSE treasury
    /\ escrow'=IF status'="settled" THEN 0 ELSE escrow
    /\ marketAuthorized'=AuthorizeMarket(p,owns,active,observed=version)
    /\ UNCHANGED <<investigation,ceremony,portal,polis,standing,finalizationReceipt,finalAuthorized,civicIssued>>
Dispute(p,owns,active,observed,commit) ==
    /\ AuthorizeMarket(p,owns,active,observed=version) /\ commit
    /\ status'="frozen" /\ version'=version+1 /\ marketReceipts'=marketReceipts\cup{"dispute"} /\ investigation'=TRUE
    /\ marketAuthorized'=AuthorizeMarket(p,owns,active,observed=version)
    /\ UNCHANGED <<confirmed,sellerPaid,treasury,escrow,ceremony,portal,polis,standing,finalizationReceipt,finalAuthorized,civicIssued>>
Mature == /\ ceremony="waiting" /\ ceremony'="mature" /\ UNCHANGED <<status,confirmed,version,marketReceipts,sellerPaid,treasury,escrow,investigation,marketAuthorized,portal,polis,standing,finalizationReceipt,finalAuthorized,civicIssued>>
PreScreen == /\ ~portal /\ portal'=TRUE /\ UNCHANGED <<status,confirmed,version,marketReceipts,sellerPaid,treasury,escrow,investigation,marketAuthorized,ceremony,polis,standing,finalizationReceipt,finalAuthorized,civicIssued>>
Approve == /\ ceremony="mature" /\ portal /\ standing /\ ~polis /\ polis'=TRUE /\ UNCHANGED <<status,confirmed,version,marketReceipts,sellerPaid,treasury,escrow,investigation,marketAuthorized,ceremony,portal,standing,finalizationReceipt,finalAuthorized,civicIssued>>
Standing == /\ standing'=~standing /\ UNCHANGED <<status,confirmed,version,marketReceipts,sellerPaid,treasury,escrow,investigation,marketAuthorized,ceremony,portal,polis,finalizationReceipt,finalAuthorized,civicIssued>>
Finalize(own,exact,commit) == /\ ceremony="mature" /\ portal /\ polis /\ standing /\ own /\ exact /\ commit
    /\ ceremony'="finalized" /\ finalizationReceipt'=TRUE /\ finalAuthorized'=own /\ exact /\ standing /\ portal /\ polis
    /\ UNCHANGED <<status,confirmed,version,marketReceipts,sellerPaid,treasury,escrow,investigation,marketAuthorized,portal,polis,standing,civicIssued>>
Issue(oath) == /\ ceremony="finalized" /\ portal /\ polis /\ oath /\ ~civicIssued /\ civicIssued'=TRUE
    /\ UNCHANGED <<status,confirmed,version,marketReceipts,sellerPaid,treasury,escrow,investigation,marketAuthorized,ceremony,portal,polis,standing,finalizationReceipt,finalAuthorized>>
Next == (\E p\in Parties,o,a,c\in BOOLEAN,v\in 0..2: Confirm(p,o,a,v,c) \/ Dispute(p,o,a,v,c)) \/ Mature \/ PreScreen \/ Approve \/ Standing \/ (\E o,e,c\in BOOLEAN:Finalize(o,e,c)) \/ (\E oath\in BOOLEAN:Issue(oath))
Spec == Init /\ [][Next]_vars
TypeOK == status\in {"held","settled","frozen"} /\ confirmed\subseteq Parties /\ version\in 0..2 /\ ceremony\in {"waiting","mature","finalized"}
Authority == marketAuthorized /\ finalAuthorized /\ (finalizationReceipt => portal /\ polis) /\ (civicIssued => finalizationReceipt)
Atomic == (confirmed=marketReceipts\cap Parties) /\ (investigation=("dispute"\in marketReceipts)) /\ (investigation=(status="frozen")) /\ (finalizationReceipt=(ceremony="finalized"))
Conservation == escrow+sellerPaid+treasury=Amount /\ sellerPaid>=0 /\ treasury>=0 /\ escrow>=0 /\ (status="settled" => confirmed=Parties /\ sellerPaid=Amount-Fee-Zone)
=============================================================================

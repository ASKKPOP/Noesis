import Foundation
import CryptoKit

struct MarketSale: Decodable, Equatable {
    let listing_id: String
    let escrow_id: String
    let bid_id: String
    let title: String
    let description: String
    let buyer_civic_did: String
    let seller_civic_did: String
    let seller_business_did: String
    let party: String
    let amount_wei: String
    let accepted_at_tick: Int64
    let buyer_confirmed: Bool
    let seller_confirmed: Bool
    let irs_fee_bps: Int64
    let settlement_timeout_ticks: Int64
    let zone_parcel_id: String?
    let zone_tax_bps: Int64
    let zone_tax_wei: String

    var ownDid: String { party == "buyer" ? buyer_civic_did : seller_civic_did }
    var ownConfirmed: Bool { party == "buyer" ? buyer_confirmed : seller_confirmed }
    var orderedFields: [(String, Any)] {
        [("listing_id",listing_id),("escrow_id",escrow_id),("bid_id",bid_id),
         ("title",title),("description",description),("buyer_civic_did",buyer_civic_did),
         ("seller_civic_did",seller_civic_did),("seller_business_did",seller_business_did),
         ("party",party),("amount_wei",amount_wei),("accepted_at_tick",accepted_at_tick),
         ("buyer_confirmed",buyer_confirmed),("seller_confirmed",seller_confirmed),
         ("irs_fee_bps",irs_fee_bps),("settlement_timeout_ticks",settlement_timeout_ticks),
         ("zone_parcel_id",zone_parcel_id as Any? ?? NSNull()),("zone_tax_bps",zone_tax_bps),("zone_tax_wei",zone_tax_wei)]
    }
    var hash: String? {
        var components: [String] = []
        for (key,value) in orderedFields {
            guard let data = try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed,.withoutEscapingSlashes]),
                  let text = String(data:data,encoding:.utf8) else { return nil }
            components.append("\"\(key)\":\(text)")
        }
        let bytes = Data(("{" + components.joined(separator:",") + "}").utf8)
        return SHA256.hash(data:bytes).map { String(format:"%02x",$0) }.joined()
    }
    func valid(at tick: Int64, civicDid: String) -> Bool {
        let limit: Int64 = 9_007_199_254_740_991
        guard [listing_id,escrow_id,bid_id].allSatisfy(ProcurementReview.uuid),
              [buyer_civic_did,seller_civic_did].allSatisfy({ $0.hasPrefix("did:civic:noesis:") }),
              buyer_civic_did != seller_civic_did, ["buyer","seller"].contains(party), ownDid == civicDid,
              !civicDid.lowercased().hasPrefix("did:civic:noesis:human:"),
              ProcurementReview.wei(amount_wei), ProcurementReview.wei(zone_tax_wei),
              let amount = Int64(amount_wei), (1...limit).contains(amount),
              let tax = Int64(zone_tax_wei), (0...amount).contains(tax),
              (0...limit).contains(accepted_at_tick), (0...limit).contains(tick), tick >= accepted_at_tick,
              (1...limit).contains(settlement_timeout_ticks), tick-accepted_at_tick <= settlement_timeout_ticks,
              (100...300).contains(irs_fee_bps), (0...limit).contains(zone_tax_bps) else { return false }
        return true
    }
}

struct MarketReview: Decodable, Equatable {
    let did: String
    let revision: Int64
    let observation: Observation
    let pending: Pending?
    struct Observation: Decodable, Equatable {
        let market_cas_version: Int
        let civic_did: String
        let lifetime_tick: Int64
        let sales: [Card]
        let count: Int
    }
    struct Card: Decodable, Equatable, Identifiable {
        let sale: MarketSale
        let sale_sha256: String
        var id: String { sale.listing_id }
    }
    struct Pending: Decodable, Equatable {
        let grant: MarketGrant
        let phase: String
    }
    func current(for snapshot: AutonomySnapshot) -> Bool {
        let view = observation
        return snapshot.automaticActive && !snapshot.paused && did == snapshot.did && revision == snapshot.revision
            && view.market_cas_version == 1 && view.count == view.sales.count && view.count <= 100
            && view.lifetime_tick >= 0 && Set(view.sales.map(\.id)).count == view.count
            && view.sales.allSatisfy { $0.sale.valid(at:view.lifetime_tick,civicDid:view.civic_did) && $0.sale.hash == $0.sale_sha256 }
    }
}

struct MarketGrant: Decodable, Equatable {
    enum Declaration: String, Codable, CaseIterable, Identifiable {
        case delivery = "delivery_confirmed", dispute = "sale_disputed"
        var id: String { rawValue }
        var title: String { self == .delivery ? "Confirm delivery" : "Dispute sale" }
    }
    let did: String
    let revision: Int64
    let operation_key: String
    let listing_id: String
    let expected_sale_sha256: String
    let declaration: Declaration
    let sale: MarketSale
    static func make(review: MarketReview, card: MarketReview.Card, declaration: Declaration, snapshot: AutonomySnapshot) -> MarketGrant? {
        guard review.current(for:snapshot), review.observation.sales.contains(card),
              declaration == .dispute || !card.sale.ownConfirmed else { return nil }
        return .init(did:review.did,revision:review.revision,operation_key:UUID().uuidString.lowercased(),
                     listing_id:card.id,expected_sale_sha256:card.sale_sha256,declaration:declaration,sale:card.sale)
    }
    func current(for snapshot: AutonomySnapshot) -> Bool {
        snapshot.automaticActive && !snapshot.paused && did == snapshot.did && revision == snapshot.revision
            && ProcurementReview.uuid(operation_key) && listing_id == sale.listing_id
            && sale.hash == expected_sale_sha256 && (declaration == .dispute || !sale.ownConfirmed)
    }
    var body: Data? {
        try? JSONSerialization.data(withJSONObject:["did":did,"revision":revision,"operation_key":operation_key,
            "listing_id":listing_id,"expected_sale_sha256":expected_sale_sha256,"declaration":declaration.rawValue,
            "sale":Dictionary(uniqueKeysWithValues:sale.orderedFields)])
    }
}

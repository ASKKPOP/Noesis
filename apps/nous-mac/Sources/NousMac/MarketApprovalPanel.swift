import SwiftUI

struct MarketApprovalPanel: View {
    let api: BrainAPI
    let snapshot: AutonomySnapshot
    let available: Bool
    @State private var review: MarketReview?
    @State private var selected = ""
    @State private var declaration: MarketGrant.Declaration = .delivery
    @State private var preview: MarketGrant?
    @State private var active: Task<Void,Never>?
    @State private var message: String?
    private var enabled: Bool { available && snapshot.automaticActive && !snapshot.paused }
    private var card: MarketReview.Card? { review?.observation.sales.first { $0.id == selected } }
    var body: some View {
        DisclosureGroup("Marketplace declarations") {
            VStack(alignment:.leading,spacing:8) {
                Button("Review held escrow") { load() }.disabled(!enabled || active != nil)
                if let review {
                    if review.observation.sales.isEmpty { Text("No eligible held escrow.").font(.caption) }
                    if let pending=review.pending { Text("Pending: \(pending.grant.declaration.title) · \(pending.grant.listing_id)").font(.caption) }
                    Picker("Sale",selection:$selected) {
                        Text("Select a sale").tag("")
                        ForEach(review.observation.sales) { Text($0.sale.title).tag($0.id) }
                    }.disabled(preview != nil)
                    if let card {
                        saleDetails(card.sale)
                        Picker("Declaration",selection:$declaration) {
                            ForEach(MarketGrant.Declaration.allCases) { Text($0.title).tag($0) }
                        }.disabled(preview != nil)
                        if let preview {
                            GroupBox("Review declaration") {
                                VStack(alignment:.leading,spacing:6) {
                                    Text(preview.declaration == .delivery ? "I confirm that the goods or work were delivered for this exact escrow." : "I declare a dispute for this exact escrow.")
                                    saleDetails(preview.sale)
                                    HStack {
                                        Button("Back") { self.preview=nil }.disabled(active != nil)
                                        Button("Authorize declaration") { submit(preview) }.disabled(!enabled || active != nil || !preview.current(for:snapshot))
                                    }
                                }
                            }
                        } else {
                            Button("Preview declaration") { preview=MarketGrant.make(review:review,card:card,declaration:declaration,snapshot:snapshot) }
                                .disabled(!enabled || active != nil || (declaration == .delivery && card.sale.ownConfirmed))
                        }
                    }
                }
                if active != nil { ProgressView().controlSize(.small) }
                if let message { Text(message).font(.caption).foregroundStyle(.secondary) }
            }.padding(.top,6)
        }
        .onChange(of:snapshot.revision) { _,_ in reset() }
        .onChange(of:snapshot.paused) { _,_ in reset() }
        .onChange(of:available) { _,value in if !value { reset() } }
        .onDisappear { reset() }
    }
    private func saleDetails(_ sale: MarketSale) -> some View {
        VStack(alignment:.leading,spacing:4) {
            Text(sale.description).textSelection(.enabled)
            LabeledContent("Listing",value:sale.listing_id).textSelection(.enabled)
            LabeledContent("Escrow",value:sale.escrow_id).textSelection(.enabled)
            LabeledContent("Accepted bid",value:sale.bid_id).textSelection(.enabled)
            LabeledContent("Your party",value:sale.party.capitalized)
            LabeledContent("Buyer",value:sale.buyer_civic_did).textSelection(.enabled)
            LabeledContent("Seller",value:sale.seller_civic_did).textSelection(.enabled)
            LabeledContent("Seller business",value:sale.seller_business_did).textSelection(.enabled)
            LabeledContent("Amount",value:"\(sale.amount_wei) wei")
            LabeledContent("Accepted lifetime tick",value:String(sale.accepted_at_tick))
            LabeledContent("Settlement window",value:"\(sale.settlement_timeout_ticks) ticks")
            LabeledContent("Buyer confirmed",value:sale.buyer_confirmed ? "Yes" : "No")
            LabeledContent("Seller confirmed",value:sale.seller_confirmed ? "Yes" : "No")
            LabeledContent("IRS fee",value:"\(sale.irs_fee_bps) bps")
            LabeledContent("Zone tax",value:"\(sale.zone_tax_wei) wei · \(sale.zone_tax_bps) bps")
            if let parcel=sale.zone_parcel_id { LabeledContent("Tax parcel",value:parcel).textSelection(.enabled) }
        }.font(.caption)
    }
    private func reset() { active?.cancel(); active=nil; review=nil; selected=""; preview=nil; message=nil }
    private func load() {
        reset(); let current=snapshot
        active=Task { @MainActor in
            defer { active=nil }
            do {
                let result=try await api.marketReview(for:current)
                guard !Task.isCancelled,result.current(for:snapshot) else { return }
                review=result
            } catch { if !Task.isCancelled { message="The current escrow review is unavailable." } }
        }
    }
    private func submit(_ grant: MarketGrant) {
        let current=snapshot
        active=Task { @MainActor in
            defer { active=nil }
            do {
                try await api.approveMarket(grant,from:current)
                guard !Task.isCancelled else { return }
                review=nil; selected=""; preview=nil; message="Approved locally. The Brain will reconcile the exact Grid receipt."
            } catch { if !Task.isCancelled { message="Approval could not be confirmed. Review the current escrow again." } }
        }
    }
}

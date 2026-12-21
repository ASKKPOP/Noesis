import CryptoKit
import SwiftUI

/// Only a public Work Card projection can be reviewed. The owner transport cannot publish a post.
struct PublicationConsentPanel: View {
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var brain: BrainProcess
    @EnvironmentObject private var account: GridAccount
    @State private var profile: TelosProfile?
    @State private var journal: JSON?
    @State private var goalID = ""
    @State private var community = ""
    @State private var work = ""
    @State private var version = ""
    @State private var preview: [String: Any]?
    @State private var previewBody = ""
    @State private var message = ""
    @State private var busy = false

    private struct Scope: Equatable {
        let session: MyNousService.Session
        let did: String
        let port: Int
        let secret: String
        let pid: Int32
        let startedAt: Double
    }
    private var scope: Scope? {
        guard let session = account.activeSession(for: app.settings.grid), let record = brain.runningRecord,
              record.port == app.settings.httpPort,
              let did = NousID.did(name: app.nousName, override: app.settings.environment["NOUS_DID"]) else { return nil }
        return Scope(session:session,did:did,port:record.port,secret:app.secret,pid:record.pid,startedAt:record.startedAt)
    }
    private func api(_ s: Scope) -> BrainAPI { BrainAPI(port:s.port,secret:s.secret) }
    private func object(_ json: JSON) -> [String: Any] {
        json.fields.reduce(into: [String: Any]()) { result, field in
            switch field.value {
            case .string(let s): result[field.key] = s
            case .number(let n): if n >= 0 && n < 9_007_199_254_740_992 && n == n.rounded() { result[field.key] = Int(n) }
            default: break
            }
        }
    }
    private func sameGrid(_ origin: String, _ s:Scope) -> Bool {
        guard let url=URL(string:origin) else{return false}
        let a=url.absoluteString.hasSuffix("/") ? String(url.absoluteString.dropLast()) : url.absoluteString
        let b=s.session.grid.absoluteString.hasSuffix("/") ? String(s.session.grid.absoluteString.dropLast()) : s.session.grid.absoluteString
        return url.user==nil && url.password==nil && url.fragment==nil && a==b
    }
    static func localSavePayload(_ draft: [String: Any]) -> [String: Any] {
        let keys:Set<String> = ["did","goal_id","goal_revision","grid_name","grid_origin","sender","community_id","work_id","work_revision","send_key","content_hash","charter_hash","policy","expiry_tick"]
        var payload=draft.filter { keys.contains($0.key) }
        payload["action"]="save"
        return payload
    }
    private func ownerBinding(_ draft: [String: Any]) -> [String: Any] {
        let keys: Set<String> = ["sender","community_id","work_id","work_revision","send_key","content_hash","charter_hash","policy","expiry_tick"]
        return draft.filter { keys.contains($0.key) }
    }
    var body: some View {
        VStack(alignment:.leading,spacing:8) {
            Text("Community publisher").font(.headline)
            Text("Review a verified public Work Card and authorize its exact content for one community. The verified paired scheduler sends approved drafts.").font(.caption).foregroundStyle(.secondary)
            if let s=scope, let profile, journal?["scope"].isNull == false {
                Picker("Private goal",selection:$goalID) {
                    Text("Choose a goal").tag("")
                    ForEach(profile.goals.filter{$0.status=="active"}) { Text($0.description).tag($0.id) }
                }
                TextField("Community ID",text:$community)
                TextField("Completed Work Card ID",text:$work)
                TextField("Work Card revision",text:$version)
                Button("Review public draft"){Task{await review(s)}}.disabled(busy || goalID.isEmpty || UUID(uuidString:community)==nil || UUID(uuidString:work)==nil || (Int(version) ?? 0)<1)
                if let preview, preview["goal_id"] as? String==goalID,
                   preview["community_id"] as? String==community.lowercased(),preview["work_id"] as? String==work.lowercased(),
                   preview["work_revision"] as? Int==Int(version) {
                    Text(previewBody).textSelection(.enabled)
                    Text("Consent expires one Grid day after preview.").font(.caption)
                    Button("Save draft and approve this exact content"){Task{await approve(preview,s)}}.disabled(busy)
                }
                ForEach(Array((journal?["drafts"].items ?? []).enumerated()),id:\.offset) { _, row in
                    VStack(alignment:.leading) {
                        Text("Work \(row["work_id"].text) · \(row["state"].text)").font(.caption).textSelection(.enabled)
                        if row["send_state"].text=="pending" { Text("Publication receipt awaiting reconciliation").font(.caption).foregroundStyle(.secondary) }
                        if row["send_state"].text=="confirmed" { Text("Publication confirmed").font(.caption).foregroundStyle(.secondary) }
                        if row["closure_state"].text=="pending" { Text("Grid withdrawal awaiting reconciliation").font(.caption).foregroundStyle(.secondary) }
                        if row["closure_state"].text=="confirmed" {
                            Text(row["closure_receipt"].isNull ? "Withdrawal confirmed" : "Withdrawal confirmed · previously published").font(.caption).foregroundStyle(.secondary)
                        }
                        HStack {
                            if row["state"].text=="draft" {Button("Reconcile approval"){Task{await approve(object(row),s)}}.disabled(busy)}
                            Button("Revoke consent",role:.destructive){Task{await revoke(row,s)}}.disabled(busy)
                        }
                    }
                }
            } else { Text("Join the Grid and sign in to manage drafts.").font(.caption).foregroundStyle(.secondary) }
            if !message.isEmpty { Text(message).font(.caption).foregroundStyle(.secondary) }
        }
        .task(id:scope) {
            profile=nil; journal=nil; preview=nil; goalID=""; message=""; busy=false
            if let s=scope { await refresh(s) }
        }
    }
    private func refresh(_ s:Scope) async {
        do {
            let p=try await api(s).telos(for:s.did), j=try await api(s).get("/local/publication-drafts")
            guard s==scope,j["did"].text==s.did,[JSON.bool(false),JSON.bool(true)].contains(j["publication_active"]) else{return}
            profile=p; journal=j
        } catch { if s==scope {message="Publication drafts unavailable."} }
    }
    private func review(_ s:Scope) async {
        guard s==scope,let g=profile?.goals.first(where:{$0.id==goalID && $0.status=="active"}),
              let row=journal?["scope"],let rev=Int(version),sameGrid(row["grid_origin"].text,s) else{return}
        busy=true; preview=nil; message=""
        defer{if s==scope {busy=false}}
        let sender=row["sender"].text,dest=community.lowercased(),source=work.lowercased()
        let reply=await account.call("POST","/api/v1/portal/community-publisher",body:["action":"preview","sender":sender,"community_id":dest,"work_id":source,"work_revision":rev],using:s.session)
        guard s==scope else{return}
        guard let reply,reply.status==200,let value=try? JSONDecoder().decode(JSON.self,from:reply.data),
              value["sender"].text==sender,value["community_id"].text==dest,value["work_id"].text==source,
              value["work_revision"].text==String(rev),value["policy"].text=="work-completion-v1",
              let tick=Int(value["preview_tick"].text),tick>=0,tick<Int.max-2880 else{message="The Grid did not authorize a public preview.";return}
        let body="Work Card \(source) was independently verified and completed (revision \(rev))."
        let digest=SHA256.hash(data:Data(body.utf8)).map{String(format:"%02x",$0)}.joined()
        guard value["body"].text==body,value["content_hash"].text==digest else{message="The public preview did not match the verified format.";return}
        preview=["did":s.did,"goal_id":g.id,"goal_revision":g.revision,"grid_name":row["grid_name"].text,
                 "grid_origin":row["grid_origin"].text,"sender":sender,"community_id":dest,"work_id":source,"work_revision":rev,
                 "send_key":UUID().uuidString.lowercased(),"content_hash":digest,"charter_hash":value["charter_hash"].text,
                 "policy":"work-completion-v1","expiry_tick":tick+2880]
        previewBody=body
    }
    private func approve(_ draft:[String:Any],_ s:Scope) async {
        guard s==scope,draft["did"] as? String==s.did,let origin=draft["grid_origin"] as? String,sameGrid(origin,s) else{return}
        busy=true; message=""
        defer{if s==scope{busy=false}}
        let local=Self.localSavePayload(draft)
        do{
            let held=try await api(s).publicationDraft(local)
            guard s==scope,held["drafts"].items.contains(where:{$0["send_key"].text==draft["send_key"] as? String && $0["state"].text=="draft"}) else{return}
            journal=held
            var command=ownerBinding(draft);command["action"]="approve";command["revision"]=0
            let reply=await account.call("POST","/api/v1/portal/community-publisher",body:command,using:s.session)
            guard s==scope else{return}
            if let reply,reply.status==200,let value=try? JSONDecoder().decode(JSON.self,from:reply.data),
               value["state"].text=="approved",value["revision"].text=="1" { message="Exact owner consent recorded. The Brain will reconcile the authorized publication.";preview=nil }
            else{message="Grid consent unconfirmed. Reconcile using the same draft."}
        }catch{if s==scope{message="The local goal or Grid scope changed; consent held."}}
    }
    private func revoke(_ row:JSON,_ s:Scope) async {
        guard s==scope,row["did"].text==s.did else{return}
        busy=true;message=""
        defer{if s==scope{busy=false}}
        do{
            let j=try await api(s).publicationDraft(["action":"revoke","did":s.did,"send_key":row["send_key"].text])
            guard s==scope else{return};journal=j
            guard sameGrid(row["grid_origin"].text,s) else {message="Local draft revoked. Reconnect its original Grid to reconcile remote consent.";return}
            let reply=await account.call("POST","/api/v1/portal/community-publisher",body:["action":"revoke","sender":row["sender"].text,"send_key":row["send_key"].text,"revision":1],using:s.session)
            guard s==scope else{return}
            if let reply,reply.status==200,let value=try? JSONDecoder().decode(JSON.self,from:reply.data),
               value["state"].text=="revoked",value["revision"].text=="2" {message="Consent revoked."}
            else {message="Local draft revoked. Grid revocation unconfirmed; reconcile using the same action."}
        }catch{if s==scope{message="Local revocation unavailable."}}
    }
}

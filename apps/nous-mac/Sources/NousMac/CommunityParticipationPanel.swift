import SwiftUI

/// Owner-local community permissions. Discovery is read-only and exact scope is saved privately.
struct CommunityParticipationPanel: View {
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var brain: BrainProcess
    @State private var profile: TelosProfile?
    @State private var journal: JSON?
    @State private var reviewed: JSON?
    @State private var community = ""
    @State private var taskID = ""
    @State private var joinEnabled = false
    @State private var readEnabled = false
    @State private var busy = false
    @State private var message = ""

    private struct Scope: Equatable {
        let did:String
        let port:Int
        let secret:String
        let pid:Int32
        let startedAt:Double
    }
    private var scope:Scope? {
        guard let record=brain.runningRecord,record.port==app.settings.httpPort,
              let did=NousID.did(name:app.nousName,override:app.settings.environment["NOUS_DID"]) else{return nil}
        return Scope(did:did,port:record.port,secret:app.secret,pid:record.pid,startedAt:record.startedAt)
    }
    private func api(_ s:Scope)->BrainAPI{BrainAPI(port:s.port,secret:s.secret)}
    var body: some View {
        VStack(alignment:.leading,spacing:8){
            Text("Community participation preparation").font(.headline)
            Text("Approve a public topic and a pending local milestone. Joining and reading are separate permissions; automatic participation remains disabled.").font(.caption).foregroundStyle(.secondary)
            if let s=scope,let journal,journal["scope"].isNull==false {
                Picker("Pending milestone",selection:$taskID){
                    Text("Choose a milestone").tag("")
                    ForEach(Array(journal["tasks"].items.enumerated()),id:\.offset){_,row in
                        Text(row["description"].text).tag(row["task_id"].text)
                    }
                }
                TextField("Community ID",text:$community)
                Button("Review public community"){Task{await review(s)}}.disabled(busy||UUID(uuidString:community)==nil)
                if let reviewed,reviewed["community_id"].text==community.lowercased(){
                    LabeledContent("Public topic",value:reviewed["topic"].text)
                    LabeledContent("Membership",value:reviewed["already_member"] == .bool(true) ? "Already a member" : "Open · free")
                    Toggle("Allow one checked free join per Grid day",isOn:$joinEnabled)
                    Toggle("Allow screened member-feed reading",isOn:$readEnabled)
                    Button("Save owner permissions"){Task{await save(reviewed,s)}}.disabled(busy||taskID.isEmpty)
                }
                if !journal["rules"].items.isEmpty{Divider()}
                ForEach(Array(journal["rules"].items.enumerated()),id:\.offset){_,rule in
                    HStack {
                        VStack(alignment:.leading){
                            Text(rule["topic"].text)
                            Text("Join \(rule["join_enabled"].text) · Read \(rule["read_enabled"].text) · \(rule["current"] == .bool(true) ? "Current" : "Held")").font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer()
                        Button("Revoke",role:.destructive){Task{await revoke(rule,s)}}.disabled(busy)
                    }
                }
                LabeledContent("Confirmed private evidence records",value:String(journal["claims"].items.count))
                LabeledContent("Join attempts on record",value:String(journal["attempts"].items.count))
            }else{Text("Join a Grid and start the Brain to configure community participation.").font(.caption).foregroundStyle(.secondary)}
            if !message.isEmpty{Text(message).font(.caption).foregroundStyle(.secondary)}
        }
        .task(id:scope){
            profile=nil;journal=nil;reviewed=nil;taskID="";message="";busy=false;joinEnabled=false;readEnabled=false
            if let s=scope{await refresh(s)}
        }
    }
    private func refresh(_ s:Scope) async {
        do{
            let p=try await api(s).telos(for:s.did),j=try await api(s).get("/local/community-participation")
            guard s==scope,j["did"].text==s.did,[JSON.bool(false),JSON.bool(true)].contains(j["active"]) else{return}
            profile=p;journal=j
        }catch{if s==scope{message="Community settings unavailable."}}
    }
    private func review(_ s:Scope) async {
        guard s==scope else{return};busy=true;reviewed=nil;message=""
        defer{if s==scope{busy=false}}
        do{
            let value=try await api(s).communityParticipation(["action":"review","did":s.did,"community_id":community.lowercased()])
            guard s==scope,value["did"].text==s.did,value["review"]["community_id"].text==community.lowercased(),
                  let local=journal?["scope"],value["review"]["grid_name"]==local["grid_name"],
                  value["review"]["grid_origin"]==local["grid_origin"],value["review"]["sender"]==local["sender"] else{return}
            reviewed=value["review"];joinEnabled=false;readEnabled=false
        }catch{if s==scope{message="The Grid did not return a current open-community quote."}}
    }
    private func save(_ reviewed:JSON,_ s:Scope) async {
        guard s==scope,let j=journal,let expected=Int(j["revision"].text),let task=Int(taskID),
              let row=j["tasks"].items.first(where:{$0["task_id"].text==taskID}),
              let goal=profile?.goals.first(where:{$0.id==row["goal_id"].text&&$0.status=="active"}) else{return}
        busy=true;message="";defer{if s==scope{busy=false}}
        let command:[String:Any]=["action":"set","did":s.did,"expected_revision":expected,"grid_name":reviewed["grid_name"].text,
            "grid_origin":reviewed["grid_origin"].text,"sender":reviewed["sender"].text,"community_id":reviewed["community_id"].text,
            "topic":reviewed["topic"].text,"charter_hash":reviewed["charter_hash"].text,"goal_id":goal.id,"goal_revision":goal.revision,
            "task_id":task,"join_enabled":joinEnabled,"read_enabled":readEnabled]
        do{
            let result=try await api(s).communityParticipation(command)
            guard s==scope,result["did"].text==s.did else{return}
            journal=result;message="Owner permissions saved privately. Automatic participation remains disabled."
        }catch{if s==scope{message="The goal, milestone, or Grid setting changed. Refreshing.";await refresh(s)}}
    }
    private func revoke(_ rule:JSON,_ s:Scope) async {
        guard s==scope,let expected=Int(journal?["revision"].text ?? "") else{return}
        busy=true;message="";defer{if s==scope{busy=false}}
        do{
            let result=try await api(s).communityParticipation(["action":"revoke","did":s.did,"expected_revision":expected,
                "grid_name":rule["grid_name"].text,"grid_origin":rule["grid_origin"].text,"sender":rule["sender"].text,"community_id":rule["community_id"].text])
            guard s==scope,result["did"].text==s.did else{return}
            journal=result;message="Owner participation permissions revoked."
        }catch{if s==scope{message="Revocation could not be saved. Refreshing.";await refresh(s)}}
    }
}

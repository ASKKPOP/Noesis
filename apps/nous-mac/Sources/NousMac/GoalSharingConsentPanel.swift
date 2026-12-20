import SwiftUI

/// Explicit owner-only preparation. The panel never dispatches a Grid mutation.
struct GoalSharingConsentPanel: View {
    @EnvironmentObject private var app:AppModel
    @EnvironmentObject private var brain:BrainProcess
    @State private var profile:TelosProfile?
    @State private var journal:JSON?
    @State private var preview:JSON?
    @State private var briefPreview:JSON?
    @State private var mode="meeting"
    @State private var peer=""
    @State private var work=""
    @State private var cardVersion=""
    @State private var operation="meeting_offer"
    @State private var taskID=""
    @State private var step=""
    @State private var message=""
    @State private var busy=false

    private struct Scope:Equatable {let did:String;let port:Int;let secret:String;let pid:Int32;let startedAt:Double}
    private var scope:Scope?{
        guard let record=brain.runningRecord,record.port==app.settings.httpPort,
              let did=NousID.did(name:app.nousName,override:app.settings.environment["NOUS_DID"]) else{return nil}
        return Scope(did:did,port:record.port,secret:app.secret,pid:record.pid,startedAt:record.startedAt)
    }
    private let meetings=["meeting_offer","meeting_confirm","meeting_withdraw","meeting_block","meeting_unblock"]
    private let works=["work_invite","work_activate","work_remove","work_accept","work_leave","work_link","work_unlink"]
    private let labels=["meeting_offer":"Offer encounter", "meeting_confirm":"Confirm encounter","meeting_withdraw":"Withdraw encounter",
                        "meeting_block":"Block peer","meeting_unblock":"Unblock peer","work_invite":"Invite coworker",
                        "work_activate":"Activate coworker","work_remove":"Remove coworker","work_accept":"Accept invitation",
                        "work_leave":"Leave roster","work_link":"Share approved Work step","work_unlink":"Revoke Work brief"]
    private func api(_ s:Scope)->BrainAPI{BrainAPI(port:s.port,secret:s.secret)}
    private func revision()->Int?{Int(journal?["revision"].text ?? "")}
    private func joined()->[String]?{
        let fields=journal?["scope"].items.map(\.text) ?? []
        return fields.count==3 ? fields:nil
    }
    var body:some View{
        VStack(alignment:.leading,spacing:8){
            Text("Goal sharing consent").font(.headline)
            Text("Prepare exact encounter or Work permissions. A confirmed current pilot-room encounter lasts one Grid day; sharing remains inactive.").font(.caption).foregroundStyle(.secondary)
            if let s=scope,let profile,let journal {
                ForEach(profile.goals.filter{$0.status=="active"}){goal in
                    let shared=journal["visibility"].items.contains{$0["goal_id"].text==goal.id&&$0["current"] == .bool(true)&&$0["public_summary"] == .bool(true)}
                    HStack{
                        Text(goal.description).lineLimit(1)
                        Spacer()
                        Button(shared ? "Make private" : "Request public summary"){Task{await visibility(goal,!shared,s)}}.disabled(busy)
                    }
                }
                Divider()
                Picker("Consent type",selection:$mode){Text("Encounter").tag("meeting");Text("Work Card").tag("work")}
                    .onChange(of:mode){_,m in preview=nil;briefPreview=nil;operation=m=="meeting" ? "meeting_offer":"work_invite"}
                if mode=="meeting"{
                    TextField("Peer Civic-DID",text:$peer).onChange(of:peer){_,_ in preview=nil}
                }else{
                    TextField("Work Card ID",text:$work).onChange(of:work){_,_ in preview=nil}
                    TextField("Current card revision",text:$cardVersion).onChange(of:cardVersion){_,_ in preview=nil}
                    TextField("Coworker Civic-DID (if required)",text:$peer)
                }
                Button("Inspect current Grid status"){Task{await inspect(s)}}.disabled(busy||joined()==nil)
                if let preview {
                    LabeledContent("Current grant revision",value:preview["version"].text)
                    if mode=="meeting" {
                        LabeledContent("Encounter",value:preview["state"].text)
                        if !preview["expires_tick"].isNull{LabeledContent("Expires at lifetime tick",value:preview["expires_tick"].text)}
                    }else{
                        LabeledContent("Your role",value:preview["role"].text)
                        if ["owner","active"].contains(preview["role"].text) && preview["open"] == .bool(true) {
                            Button("Read authorized brief"){Task{await readBrief(preview,s)}}.disabled(busy)
                        }
                        if let briefPreview {
                            Text(briefPreview["milestone"].text).font(.callout)
                            ForEach(briefPreview["constraints"].items.map(\.text),id:\.self){Text($0).font(.caption)}
                            ForEach(briefPreview["allowed_evidence"].items.map(\.text),id:\.self){Text($0).font(.caption)}
                        }
                        ForEach(Array(preview["members"].items.enumerated()),id:\.offset){_,row in
                            LabeledContent(row["did"].text,value:row["state"].text)
                        }
                    }
                    Picker("Action",selection:$operation){ForEach(mode=="meeting" ? meetings:works,id:\.self){Text(labels[$0] ?? $0).tag($0)}}
                    if operation=="work_link" {
                        Picker("Private milestone",selection:$taskID){
                            Text("Choose milestone").tag("")
                            ForEach(Array(journal["tasks"].items.enumerated()),id:\.offset){_,task in Text(task["description"].text).tag(task["task_id"].text)}
                        }
                        TextField("Approved public Work step number",text:$step)
                        Text("Complete Work Card \(work.lowercased()) revision \(cardVersion) step \(step). Private goal and milestone text stay here.").font(.caption).foregroundStyle(.secondary)
                    }
                    Button("Save exact five-minute consent"){Task{await stage(preview,s)}}.disabled(busy)
                }
                ForEach(Array(journal["drafts"].items.enumerated()),id:\.offset){_,row in
                    HStack{
                        VStack(alignment:.leading){Text(labels[row["intent"]["action"].text] ?? row["intent"]["action"].text)
                            Text(row["state"].text+(row["current"] == .bool(true) ? " · current":" · held")).font(.caption).foregroundStyle(.secondary)}
                        Spacer()
                        if row["state"].text=="staged" {
                            Button("Cancel",role:.destructive){Task{await cancel(row,s)}}.disabled(busy)
                        }
                    }
                }
            }else{Text("Start the Brain to prepare private sharing consent.").font(.caption).foregroundStyle(.secondary)}
            if !message.isEmpty{Text(message).font(.caption).foregroundStyle(.secondary)}
        }
        .task(id:scope){profile=nil;journal=nil;preview=nil;briefPreview=nil;message="";busy=false;if let s=scope{await refresh(s)}}
    }
    private func refresh(_ s:Scope)async{
        do{let p=try await api(s).telos(for:s.did),j=try await api(s).get("/local/goal-sharing")
            guard s==scope,j["did"].text==s.did,j["sharing_active"] == .bool(false) else{return};profile=p;journal=j
        }catch{if s==scope{message="Sharing consent unavailable."}}
    }
    private func send(_ command:[String:Any],_ s:Scope)async{
        guard s==scope else{return};busy=true;message="";defer{if s==scope{busy=false}}
        do{let result=try await api(s).goalSharing(command);guard s==scope,result["did"].text==s.did else{return};journal=result;message="Saved locally. No Grid mutation dispatched."}
        catch{if s==scope{message="Consent is stale or unavailable. Refreshing.";await refresh(s)}}
    }
    private func visibility(_ goal:TelosProfile.Goal,_ value:Bool,_ s:Scope)async{
        guard let rev=revision() else{return}
        await send(["action":"visibility","did":s.did,"expected_revision":rev,"goal_id":goal.id,"goal_revision":goal.revision,"public_summary":value],s)
    }
    private func inspect(_ s:Scope)async{
        guard s==scope,let joined=joined() else{return};preview=nil;busy=true;message=""
        defer{if s==scope{busy=false}}
        let modeAtRequest=mode,peerAtRequest=peer,workAtRequest=work,cardAtRequest=cardVersion
        var query:[String:Any]=["action":"meeting_status","peer":peer]
        if mode=="work"{guard let card=Int(cardVersion) else{return};query=["action":"work_status","work_id":work.lowercased(),"card_version":card]}
        do{let result=try await api(s).goalSharing(["action":"inspect","did":s.did,"scope":joined,"query":query])
            guard s==scope,result["did"].text==s.did,mode==modeAtRequest,
                  (mode=="meeting" ? peer==peerAtRequest : work==workAtRequest && cardVersion==cardAtRequest) else{return};preview=result["projection"]
        }catch{if s==scope{message="The inactive or unavailable Grid did not return current sharing status."}}
    }
    private func readBrief(_ reviewed:JSON,_ s:Scope)async{
        guard s==scope,let joined=joined(),let card=Int(reviewed["card_version"].text),let version=Int(reviewed["version"].text) else{return}
        busy=true;briefPreview=nil;message="";defer{if s==scope{busy=false}}
        do{let result=try await api(s).goalSharing(["action":"inspect","did":s.did,"scope":joined,"query":[
            "action":"work_read","work_id":reviewed["work_id"].text,"card_version":card,"version":version]])
            guard s==scope,result["did"].text==s.did,mode=="work",work.lowercased()==reviewed["work_id"].text,cardVersion==reviewed["card_version"].text else{return};briefPreview=result["projection"]["brief"]
        }catch{if s==scope{message="Brief unavailable or revoked."}}
    }
    private func stage(_ reviewed:JSON,_ s:Scope)async{
        guard let rev=revision(),let joined=joined(),let version=Int(reviewed["version"].text) else{return}
        var intent:[String:Any]=["action":operation,"version":version]
        if mode=="meeting"{intent["peer"]=peer;if operation=="meeting_confirm"{intent["id"]=reviewed["id"].text}}
        else{
            guard let card=Int(reviewed["card_version"].text),reviewed["work_id"].text==work.lowercased() else{return}
            intent["work_id"]=work.lowercased();intent["card_version"]=card
            if ["work_invite","work_activate","work_remove"].contains(operation){intent["peer"]=peer}
            if operation=="work_link"{
                guard let task=journal?["tasks"].items.first(where:{$0["task_id"].text==taskID}),let t=Int(taskID),let number=Int(step),
                      let goal=profile?.goals.first(where:{$0.id==task["goal_id"].text&&$0.status=="active"}) else{return}
                intent["goal_id"]=goal.id;intent["goal_revision"]=goal.revision;intent["task_id"]=t;intent["step"]=number
            }
        }
        await send(["action":"stage","did":s.did,"expected_revision":rev,"scope":joined,"request_key":UUID().uuidString.lowercased(),"intent":intent],s)
    }
    private func cancel(_ row:JSON,_ s:Scope)async{
        guard let rev=revision() else{return}
        await send(["action":"cancel","did":s.did,"expected_revision":rev,"request_key":row["request_key"].text],s)
    }
}

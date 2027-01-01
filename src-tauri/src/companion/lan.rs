//! Optional LAN-only encrypted WS listener. Never expose HTTP routes on this socket.
use super::*;
use super::e2ee::{decode_e2ee_key, decrypt_frame, encrypt_frame, EncryptedEnvelope};
use std::{net::Ipv4Addr,time::Duration};
use tokio::sync::mpsc;

pub(super) fn address(input:&str)->Result<Option<Ipv4Addr>,String>{
    if input.trim().is_empty(){return Ok(None)}
    input.trim().parse::<Ipv4Addr>().ok().filter(|ip|ip.is_private()).map(Some)
        .ok_or_else(||"请填写这台 Mac 的私网 IPv4 地址，留空关闭".into())
}
pub(super) async fn start(cfg:&CompanionConfig,state:Arc<GatewaySharedState>,mut stop:watch::Receiver<bool>)->Result<(),String>{
    let Some(ip)=address(&cfg.lan_ip)? else{return Ok(())};
    let listener=TcpListener::bind((ip,cfg.port)).await.map_err(|e|format!("私网监听失败，检查地址与端口。{e}"))?;
    let room=format!("lan_{}",cfg.relay_room_id);
    let key=decode_e2ee_key(&cfg.lan_key)?;
    let app=Router::new().route("/ws/{id}",get(move |ws:WebSocketUpgrade,ConnectInfo(peer):ConnectInfo<SocketAddr>,Path(id):Path<String>|async move{
        if !matches!(peer.ip(),std::net::IpAddr::V4(a) if a.is_private() && a!=ip) || room!=id {
           return StatusCode::FORBIDDEN.into_response();
        }
        ws.max_message_size(16*1024*1024).on_upgrade(move|socket|serve(socket,state,peer,key,id))
    }));
    tokio::spawn(async move{
        let _=axum::serve(listener,app.into_make_service_with_connect_info::<SocketAddr>())
            .with_graceful_shutdown(async move{let _=stop.changed().await;}).await;
    });
    Ok(())
}

async fn serve(mut socket:WebSocket,state:Arc<GatewaySharedState>,peer:SocketAddr,key:[u8;32],room:String){
    let mut revoke=state.revoke_tx.subscribe();
    let challenge=generate_room_id();
    let session=format!("{room}.{challenge}");
    let hello=json!({"sys":"lan","session":challenge});
    if socket.send(Message::Text(hello.to_string().into())).await.is_err(){return}
    let routes=build_router(state.clone()).layer(axum::Extension(ConnectInfo(peer)));
    let bearer=state.access_token.read().await.clone();
    let (out,mut rx)=mpsc::channel(32);
    let mut events=state.manager.subscribe_events();
    let mut seen=std::collections::HashSet::new();
    let mut jobs=tokio::task::JoinSet::new();
    let deadline=tokio::time::sleep(Duration::from_secs(12));
    tokio::pin!(deadline);
    loop{
        tokio::select!{
           _=revoke.recv()=>break,
           _=&mut deadline,if seen.is_empty()=>break,
           _=jobs.join_next(),if !jobs.is_empty()=>{},
           data=socket.recv()=>{
              let raw=match data{Some(Ok(Message::Text(text)))=>text,Some(Ok(Message::Ping(_) | Message::Pong(_)))=>continue,_=>break};
              if jobs.len()>=16 || seen.len()>=65536 || decrypt_frame(&key,&session,&raw).is_err(){break}
              let Ok(frame)=serde_json::from_str::<EncryptedEnvelope>(&raw) else{break};
              if !seen.insert(frame.iv){break}
              let (router,token,tx,sid)=(routes.clone(),bearer.clone(),out.clone(),session.clone());
              jobs.spawn(async move{relay_client::handle_encrypted_client_frame(&key,&sid,&raw,router,&token,tx).await;});
           }
           Some(packet)=rx.recv()=>if socket.send(Message::Text(packet.into())).await.is_err(){break},
           event=events.recv(),if !seen.is_empty()=>{
             let Ok(event)=event else{break};
             if state.manager.mobile_event(&event,true){
               let payload=json!({"t":"evBatch","events":[event]});
               let Ok(packet)=encrypt_frame(&key,&session,payload.to_string().as_bytes()) else{break};
               if socket.send(Message::Text(packet.into())).await.is_err(){break}
             }
           }
        }
    }
}
#[test]
fn require_explicit_private_address(){
    assert!(address("").unwrap().is_none());
    assert!(address("192.168.1.1").unwrap().is_some());
    for ip in ["0.0.0.0","127.0.0.1","203.0.113.2","::","example.org"]{assert!(address(ip).is_err());}
}

#[tokio::test]
async fn encrypted_private_session_bootstraps_then_respects_revocation(){
    use tokio_tungstenite::{connect_async,tungstenite::Message as Ws};
    let store=Arc::new(LocalStore::open(std::path::Path::new(":memory:")).unwrap());
    let diag=Arc::new(DiagnosticsStore::new());
    let manager=Arc::new(EnvironmentManager::new(diag.clone(),store.clone()));
    let state=CompanionGateway::new(store.clone(),manager,diag).shared.clone();
    let mut profile=store.get_env_profile("env-local-mac").unwrap().unwrap();
    profile.options.lan_only=true;
    store.upsert_env_profile(&profile).unwrap();
    let room=generate_room_id();
    let key=decode_e2ee_key(&generate_e2ee_key()).unwrap();
    let inside=room.clone();
    let app=Router::new().route("/ws",get(move|upgrade:WebSocketUpgrade| async move{
        upgrade.on_upgrade(move|socket|serve(socket,state,"192.168.1.2:6543".parse().unwrap(),key,inside))
    }));
    let listener=TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr=listener.local_addr().unwrap();
    let server=tokio::spawn(async move{axum::serve(listener,app).await.unwrap()});
    tokio::time::timeout(Duration::from_secs(4), async {
        let (mut socket,_)=connect_async(format!("ws://{addr}/ws")).await.unwrap();
        let hello:Value=serde_json::from_str(socket.next().await.unwrap().unwrap().to_text().unwrap()).unwrap();
        let session=format!("{room}.{}",hello["session"].as_str().unwrap());
        for (path,expected) in [("/api/bootstrap",200),("/api/envs/env-local-mac/threads",403)]{
           let req=json!({"t":"req","id":path,"path":path,"method":"GET"});
           let data=encrypt_frame(&key,&session,req.to_string().as_bytes()).unwrap();
           socket.send(Ws::Text(data.into())).await.unwrap();
           let frame=socket.next().await.unwrap().unwrap();
           let decoded=decrypt_frame(&key,&session,frame.to_text().unwrap()).unwrap();
           let body:Value=serde_json::from_slice(&decoded).unwrap();
           assert_eq!(body["status"],expected);
           if expected==200{
              assert!(body["body"]["profiles"].as_array().unwrap().iter().any(|p|p["id"]==profile.id));
              profile.options.desktop_only=true;
              store.upsert_env_profile(&profile).unwrap();
           }
        }
    }).await.unwrap();
    server.abort();
}

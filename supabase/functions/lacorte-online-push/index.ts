import webpush from "npm:web-push@3.6.7";
import {createClient} from "npm:@supabase/supabase-js@2";
const url=Deno.env.get("SUPABASE_URL")!,role=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const vapidPublic=Deno.env.get("VAPID_PUBLIC_KEY")||"",vapidPrivate=Deno.env.get("VAPID_PRIVATE_KEY")||"";
const hookSecret=Deno.env.get("LACORTE_PUSH_WEBHOOK_SECRET")||"";
Deno.serve(async req=>{\n const cors={"Access-Control-Allow-Origin":"https://socortes5555-sudo.github.io","Access-Control-Allow-Headers":"authorization,apikey,content-type,x-lacorte-push-secret","Access-Control-Allow-Methods":"GET,POST,OPTIONS"};\n if(req.method==="OPTIONS")return new Response(null,{headers:cors});
 if(req.method==="GET")return Response.json({publicKey:vapidPublic,ready:!!(vapidPublic&&vapidPrivate&&hookSecret)},{headers:cors});
 if(req.method!=="POST")return new Response("Method not allowed",{status:405});
 if(!hookSecret||req.headers.get("x-lacorte-push-secret")!==hookSecret)return new Response("Forbidden",{status:403});
 if(!vapidPublic||!vapidPrivate)return Response.json({error:"VAPID not configured"},{status:503});
 const payload=await req.json().catch(()=>({}));
 if(payload.type!=="INSERT"||payload.table!=="lacorte_whatsapp_orders"||!payload.record?.id)return Response.json({ignored:true});
 const supabase=createClient(url,role,{auth:{persistSession:false}});
 const {data:subs,error}=await supabase.from("lacorte_admin_push_subscriptions").select("id,endpoint,p256dh,auth_key");
 if(error)return Response.json({error:error.message},{status:500});
 webpush.setVapidDetails("mailto:admin@lacorte.example",vapidPublic,vapidPrivate);
 const message=JSON.stringify({order_id:payload.record.id});
 let sent=0;
 for(const sub of subs||[]){
  try{await webpush.sendNotification({endpoint:sub.endpoint,keys:{p256dh:sub.p256dh,auth:sub.auth_key}},message,{TTL:3600,urgency:"high"});sent++}
  catch(e){if(e?.statusCode===404||e?.statusCode===410)await supabase.from("lacorte_admin_push_subscriptions").delete().eq("id",sub.id)}
 }
 return Response.json({sent});
});
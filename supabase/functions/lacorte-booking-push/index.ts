import webpush from "npm:web-push@3.6.7";
import {createClient} from "npm:@supabase/supabase-js@2";

const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
Deno.serve(async req=>{
 const secret=req.headers.get('x-lacorte-push-secret');
 if(req.method!=='POST'||!secret)return new Response('Forbidden',{status:403});
 const check=await db.rpc('lacorte_push_check_secret',{p_secret:secret});
 if(check.error||check.data!==true)return new Response('Forbidden',{status:403});
 const config=await db.from('lacorte_push_config').select('public_key,private_key').eq('id',1).maybeSingle();
 if(config.error||!config.data?.public_key||!config.data?.private_key)return new Response('Push indisponível',{status:503});
 webpush.setVapidDetails('mailto:admin@lacorte.example',config.data.public_key,config.data.private_key);
 const {data:rows,error}=await db.rpc('lacorte_booking_push_claim');
 if(error)return Response.json({error:'Não foi possível consultar lembretes'},{status:500});
 let sent=0;
 for(const row of rows||[]){
  try{
   const time=new Date(row.starts_at).toLocaleTimeString('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit'});
   await webpush.sendNotification({endpoint:row.endpoint,keys:{p256dh:row.p256dh,auth:row.auth_key}},JSON.stringify({title:'La Corte • Agendamento',body:'Seu horário é às '+time+'. Abra o aplicativo e apresente seu código na chegada.'}),{TTL:1800,urgency:'high'});
   await db.rpc('lacorte_booking_push_ack',{p_booking_id:row.booking_id,p_subscription_id:row.subscription_id,p_gone:false});sent++;
  }catch(e){if(e?.statusCode===404||e?.statusCode===410)await db.rpc('lacorte_booking_push_ack',{p_booking_id:row.booking_id,p_subscription_id:row.subscription_id,p_gone:true});}
 }
 return Response.json({sent});
});

// Existing codes remain redeemable through the verified account join flow.
// Old clients must update before issuing or emailing new invitations.
const headers={
 "Access-Control-Allow-Origin":"*",
 "Access-Control-Allow-Headers":"authorization, apikey, x-client-info, content-type",
 "Access-Control-Allow-Methods":"POST, OPTIONS",
 "Cache-Control":"no-store",
};
Deno.serve((request:Request)=>{
 if(request.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(request.method!=="POST")return Response.json({error:"method"},{status:405,headers});
 return Response.json({error:"update_required"},{status:403,headers});
});

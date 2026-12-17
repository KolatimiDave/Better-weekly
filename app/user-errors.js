// Only locally defined, user-facing copy may cross the UI error boundary.
// Never display raw provider/database/browser messages, response bodies or details.
const messages=Object.freeze({
 offline:'You’re offline. Reconnect and try again.',
 network:'Couldn’t reach Better Weekly. Check your connection and try again.',
 rate:'Too many attempts. Wait a little and try again.',
 session:'Your session has expired. Sign in again.',
 denied:'You don’t have permission to make this change.',
 invalid:'Check your entries and try again.',
 conflict:'This item changed or already exists. Refresh and try again.',
 unavailable:'This item is no longer available. Refresh and try again.',
 invite:'This invitation is expired, revoked, already used or not available to your account.',
 connected:'You already have a workspace with this person.',
 verify:'Verify your email first, then try again.',
 legacy:'Ask your partner to send a new invitation.',
 credentials:'Couldn’t sign in. Check your email and password.',
 weak:'Choose a stronger password with at least 12 characters.',
 recovery:'This recovery link is invalid or expired. Request a new one.',
 password:'Current password could not be verified.',
 mismatch:'New passwords do not match.',
 deleteConfirm:'Type DELETE to confirm.',
 full:'You already have three priorities for this week.',
 nextFull:'Next week already has three priorities. Choose another week or free a slot.',
 partner:'Your partner needs to join the workspace first.',
 activityDate:'Choose an activity date within the selected period.',
 changed:'This plan has changed. Refresh and review it before trying again.',
 turn:'It is your partner’s turn to propose an activity.',
 actionUnavailable:'That action is no longer available. Refresh and try again.',
 storage:'This device couldn’t save the edit locally. Keep your text and free up storage or reconnect before trying again.',
 pushUnsupported:'This browser doesn’t support push notifications. Try a supported browser or the installed app.',
 pushDenied:'Notifications are blocked. Allow them in your browser or phone settings, then try again.',
 pushWorker:'Close and reopen Better Weekly while online, then try enabling notifications again.',
 pushRegistration:'This device couldn’t register for notifications. Update your browser, check your connection, then try again.',
 pushUnavailable:'Push notifications are temporarily unavailable. Try again later.',
 pushTest:'Enable notifications on this device first.',
 pushQueue:'Couldn’t queue a test notification. Wait a minute and try again.',
 emailQueue:'Couldn’t queue a test email. Wait a minute and try again (maximum five per day).',
 emailStatus:'Couldn’t check email delivery. Your preferences are unchanged; try again.',
 emailDelivery:'The invitation email could not be sent. Try again later or share an invitation link.',
 emailConfig:'Email invitations are temporarily unavailable. Share an invitation link instead.',
 calendarBusy:'Calendar sync is in progress. Try again shortly.',
 calendarReconnect:'Reconnect Google Calendar to resume synchronization.',
 calendarExpired:'Calendar authorization expired. Connect again.',
 calendarScope:'Allow Better Weekly to manage its dedicated calendar, then try again.',
 calendarOfflineAccess:'Google did not allow ongoing calendar access. Connect again.',
 calendarAuth:'Calendar authorization was not completed. Sign in and connect again.',
 calendarUnavailable:'Google Calendar is temporarily unavailable. Try again.',
 version:'That version is no longer available. Refresh and try again.',
 invitationLink:'Generate a fresh invitation link first.',
 registrationDisabled:'Registration is temporarily unavailable.',
 emailDisabled:'Email changes are temporarily unavailable.',
 signup:'Couldn’t create your account. Check your entries and try again.',
 authRequest:'Couldn’t complete the request. Check your connection and try again.',
 save:'Couldn’t save your changes. Your entries are still here; try again.',
 action:'Couldn’t complete that action. Try again.',
 pushOn:'Couldn’t enable notifications on this device. Check your connection and try again.',
 pushOff:'Couldn’t turn off notifications on this device. Try again.',
 clipboard:'Couldn’t copy the text. Try again or select and copy it manually.',
 export:'Couldn’t export your data. Reconnect and try again.',
 inviteAction:'Couldn’t complete the invitation request. Try again.',
 workspace:'Couldn’t update the workspace. Refresh and try again.',
 todo:'Couldn’t update the to-do. Try again.'
});
class FriendlyError extends Error {constructor(key){super(Object.hasOwn(messages,key)?messages[key]:messages.action);this.key=key;}}
export const friendlyError=key=>new FriendlyError(key);
const codes=Object.freeze({
 invalid_invite:'invite',already_connected:'connected',verification_required:'verify',reauthentication_required:'session',invalid_input:'invalid',legacy_invitation:'legacy',unavailable:'unavailable',retry:'conflict',rate_limited:'rate',over_request_rate_limit:'rate',over_email_send_rate_limit:'rate',over_sms_send_rate_limit:'rate',email_not_confirmed:'verify',invalid_credentials:'credentials',weak_password:'weak',otp_expired:'recovery',session_not_found:'session',refresh_token_not_found:'session',PGRST301:'session',PGRST303:'session',42501:'denied',23505:'conflict',23503:'unavailable',23514:'invalid',22007:'invalid','22P02':'invalid',PGRST116:'unavailable'
});
const exact=Object.freeze({
 'New passwords do not match.':'mismatch','Current password could not be verified.':'password','Type DELETE to confirm.':'deleteConfirm',
 'Your three priority slots are full for this week.':'full','Reconnect to make this change.':'offline',
 'Open a valid password recovery link first.':'recovery','Registration is not enabled yet.':'registrationDisabled','Email changes are not enabled yet.':'emailDisabled',
 'Too many requests. Try again later.':'rate','Version unavailable':'version','Invitation unavailable.':'invite',
 'Generate a fresh invitation link first.':'invitationLink','Calendar authorization was not completed. Sign in and connect again.':'calendarAuth'
});
const domainPrefixes=[['Next week is full','nextFull'],['Your partner must join first','partner'],['The activity date must be within its period','activityDate'],['Plan changed','changed'],['It is your partner’s turn','turn'],['That action is no longer available','actionUnavailable']];
export function userError(error,context='action',online=true){
 if(error instanceof FriendlyError)return Object.hasOwn(messages,error.key)?messages[error.key]:messages.action;
 if(error?.name==='QuotaExceededError'||(error?.name==='SecurityError'&&['save','priority-edit','todo-add','todo-edit','todo-complete','status'].includes(context)))return messages.storage;
 if(!online)return messages.offline;
 const code=String(error?.code??''),status=Number(error?.status??error?.statusCode),raw=typeof error?.message==='string'?error.message:'';
 // Account recovery and registration must not disclose whether an email exists.
 const privateAuth=['public-signup','recover','verify-resend'].includes(context);
 if(status===429||(Object.hasOwn(codes,code)&&codes[code]==='rate'))return messages.rate;
 if(privateAuth&&['user_already_exists','email_exists','user_not_found','account_exists'].includes(code))return context==='public-signup'?messages.signup:messages.authRequest;
 if(context==='signup'&&code==='invalid_invite')return 'Check your invitation code and email. After five attempts, wait an hour and try again.';
 if(context==='signup'&&code==='account_exists')return 'An account is already set up for this email. Try signing in.';
 if(Object.hasOwn(codes,code))return messages[codes[code]];
 if(status===401)return context==='signin'?messages.credentials:messages.session;
 if(status===403)return messages.denied;
 if(Object.hasOwn(exact,raw))return messages[exact[raw]];
 if(raw.startsWith('Reconnect to '))return messages.offline;
 for(const [prefix,key] of domainPrefixes)if(raw.startsWith(prefix))return messages[key];
 if(context.startsWith('push')&&(/registration failed|push service error|subscription failed/i.test(raw)||error?.name==='AbortError'))return messages.pushRegistration;
 if(context.startsWith('push')&&error?.name==='NotAllowedError')return messages.pushDenied;
 if(/failed to fetch|networkerror|network request failed|load failed|fetch failed/i.test(raw)||error?.name==='NetworkError')return messages.network;
 if(context==='signin')return messages.credentials;
 if(context==='public-signup'||context==='signup')return messages.signup;
 if(['recover','verify-resend','reset-password','account-password','account-email','account-deletion'].includes(context))return messages.authRequest;
 if(context.startsWith('calendar'))return messages.calendarUnavailable;
 if(context==='push-on'||context==='push-onboarding')return messages.pushOn;
 if(context==='push-off')return messages.pushOff;
 if(context==='push-test')return messages.pushQueue;
 if(context==='email-test')return messages.emailQueue;
 if(context==='email-status')return messages.emailStatus;
 if(context==='invite-copy'||context==='copy-recovery')return messages.clipboard;
 if(context.startsWith('invite'))return messages.inviteAction;
 if(context==='account-export')return messages.export;
 if(context==='workspace-manage')return messages.workspace;
 if(context==='todo-complete')return messages.todo;
 return messages[['save','priority-edit','todo-add','todo-edit'].includes(context)?'save':'action'];
}

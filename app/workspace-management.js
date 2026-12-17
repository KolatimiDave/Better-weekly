// Keep confirmation copy independent of mutable button text and only show
// progress after the user confirms. Shared by all workspace lifecycle actions.
export const workspaceActions=Object.freeze({
 archive:{title:'Archive workspace?',description:'Hide this workspace and pause your notifications. Your partner can still use it.',label:'Archive workspace',pending:'Archiving…',success:'Workspace archived.',danger:false},
 restore:{title:'Restore workspace?',description:'Show this workspace and resume your notifications.',label:'Restore workspace',pending:'Restoring…',success:'Workspace restored.',danger:false},
 end:{title:'End relationship?',description:'End the relationship for both members. Neither member will be able to open shared records again. Existing records are retained securely.',label:'End relationship',pending:'Ending…',success:'Relationship ended.',danger:true},
 block:{title:'End and block partner?',description:'End the relationship and prevent either account from joining a new relationship with the other until you unblock.',label:'End and block partner',pending:'Ending and blocking…',success:'Relationship ended and partner blocked.',danger:true},
 unblock:{title:'Unblock future invitations?',description:'Allow future invitations from this account. The ended relationship stays closed.',label:'Unblock',pending:'Unblocking…',success:'Future invitations unblocked.',danger:false}
});
export async function runWorkspaceManagement(operation,{confirm,pending,save,refresh,notify}){
 if(!Object.hasOwn(workspaceActions,operation))return false;
 const {title,description,label,danger,pending:working,success}=workspaceActions[operation];
 if(!await confirm({title,description,label,danger}))return false;
 pending(working);
 await save();
 if(await refresh())notify(success);
 return true;
}

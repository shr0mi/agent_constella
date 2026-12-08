import type { TeamMember, TeamSnapshot, TeamTask } from './team'

export function memberName(member?: TeamMember): string | undefined {
  return member?.username || member?.email.split('@')[0]
}

export function memberRank(member?:TeamMember):number {
  return member?.role==='admin'?3:member?.role==='member'?(member.level==='senior'?2:1):0
}
export function teamMember(state:TeamSnapshot,organizationId:string,userId=state.user?.id) {
  return state.members.find(m=>m.organization_id===organizationId && m.user_id===userId)
}
export function canManageMember(actor:TeamMember|undefined,target:TeamMember|undefined):boolean {
  const rank=memberRank(actor)
  return rank>0 && (rank===3 || !!target && (actor?.user_id===target.user_id || rank>memberRank(target)))
}
export function nodeAssignment(state:TeamSnapshot,taskId:string,nodeId:string) {
  return state.nodeAssignments?.find(a=>a.task_id===taskId && a.node_id===nodeId)
}
export function canEditTeamNode(state:TeamSnapshot,task:TeamTask,nodeId:string):boolean {
  const actor=teamMember(state,task.organization_id),owner=nodeAssignment(state,task.id,nodeId)?.assignee_id
  return owner?canManageMember(actor,teamMember(state,task.organization_id,owner)):memberRank(actor)>=2 || memberRank(actor)>0 && task.created_by===state.user?.id
}
export function canWorkTeamNode(state:TeamSnapshot,task:TeamTask,nodeId:string):boolean {
  return memberRank(teamMember(state,task.organization_id))>0 && (!nodeAssignment(state,task.id,nodeId)?.assignee_id || canEditTeamNode(state,task,nodeId))
}
export function canStructureTeamTree(state:TeamSnapshot,task:TeamTask):boolean {
  const rank=memberRank(teamMember(state,task.organization_id))
  return rank===3 || rank===2 && !!task.graph?.nodes.every(n=>['start','end'].includes(n.type) || canEditTeamNode(state,task,n.id))
}
export function canEditTeamTask(state:TeamSnapshot,task:TeamTask):boolean {
  const actor=teamMember(state,task.organization_id)
  return canManageMember(actor,teamMember(state,task.organization_id,task.assignee_id ?? task.created_by)) && (task.graph?.nodes.every(n=>['start','end'].includes(n.type) || !nodeAssignment(state,task.id,n.id)?.assignee_id || canEditTeamNode(state,task,n.id)) ?? true)
}

export const taskAssignmentRestricted = 'You do not have permission to assign or reassign this task. Please contact your team lead.'

export function canAssignTeamTask(state:TeamSnapshot,task:TeamTask):boolean {
  return memberRank(teamMember(state,task.organization_id))>=2 && canEditTeamTask(state,task)
}

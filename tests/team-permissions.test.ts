import { describe, expect, it } from 'vitest'
import { canEditTeamNode, canEditTeamTask, canManageMember, canStructureTeamTree, canWorkTeamNode } from '../src/shared/team-permissions'
import type { TeamMember, TeamSnapshot, TeamTask } from '../src/shared/team'

const members:TeamMember[]=[
  {organization_id:'org',user_id:'admin',email:'admin@example.test',role:'admin'},
  {organization_id:'org',user_id:'senior',email:'senior@example.test',role:'member',level:'senior'},
  {organization_id:'org',user_id:'peer',email:'peer@example.test',role:'member',level:'senior'},
  {organization_id:'org',user_id:'junior',email:'junior@example.test',role:'member',level:'junior'},
  {organization_id:'org',user_id:'other',email:'other@example.test',role:'member',level:'junior'},
  {organization_id:'org',user_id:'viewer',email:'viewer@example.test',role:'viewer'},
]
const task={id:'task',organization_id:'org',created_by:'admin',graph:{nodes:[{id:'senior-node',type:'agent'},{id:'junior-node',type:'agent'},{id:'open-node',type:'agent'}]}} as TeamTask
function state(actor:string):TeamSnapshot {
  return {user:{id:actor,email:actor+'@example.test'},members,nodeAssignments:[
    {task_id:'task',node_id:'senior-node',assignee_id:'senior'},
    {task_id:'task',node_id:'junior-node',assignee_id:'junior'},
  ]} as TeamSnapshot
}
describe('team node hierarchy',()=>{
  it('lets Seniors manage Junior work, and protects Seniors from Juniors and peers',()=>{
    expect(canEditTeamNode(state('senior'),task,'junior-node')).toBe(true)
    expect(canEditTeamNode(state('junior'),task,'senior-node')).toBe(false)
    expect(canEditTeamNode(state('peer'),task,'senior-node')).toBe(false)
    expect(canEditTeamNode(state('other'),task,'junior-node')).toBe(false)
  })
  it('keeps an assigned node available to its owner and an Admin',()=>{
    expect(canWorkTeamNode(state('junior'),task,'junior-node')).toBe(true)
    expect(canWorkTeamNode(state('other'),task,'junior-node')).toBe(false)
    expect(canWorkTeamNode(state('admin'),task,'senior-node')).toBe(true)
  })
  it('allows open work to be claimed while keeping its plan protected',()=>{
    expect(canWorkTeamNode(state('junior'),task,'open-node')).toBe(true)
    expect(canEditTeamNode(state('junior'),task,'open-node')).toBe(false)
    expect(canEditTeamNode(state('junior'),{...task,created_by:'junior'},'open-node')).toBe(true)
  })
  it('limits structure edits to Seniors who can manage existing work or Admins',()=>{
    expect(canStructureTeamTree(state('junior'),task)).toBe(false)
    expect(canStructureTeamTree(state('senior'),task)).toBe(true)
    expect(canStructureTeamTree(state('peer'),task)).toBe(false)
    expect(canStructureTeamTree(state('admin'),task)).toBe(true)
  })
  it('does not let task input edits bypass protected assignments',()=>{
    expect(canEditTeamTask(state('junior'),task)).toBe(false)
    expect(canEditTeamTask(state('junior'),{...task,created_by:'junior'})).toBe(false)
    expect(canEditTeamTask(state('admin'),task)).toBe(true)
  })
  it('excludes Viewers, outsiders and higher-level assignment targets',()=>{
    expect(canWorkTeamNode(state('viewer'),task,'open-node')).toBe(false)
    expect(canWorkTeamNode(state('outsider'),task,'open-node')).toBe(false)
    expect(canManageMember(members[3],members[1])).toBe(false)
    expect(canManageMember(members[1],members[3])).toBe(true)
    expect(canManageMember(members[1],members[2])).toBe(false)
  })
})

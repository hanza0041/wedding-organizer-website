const normalize = value => String(value || '').trim().toLowerCase();
const emailTokens = contact => normalize(contact).match(/[^\s,;<>()[\]"']+@[^\s,;<>()[\]"']+/g) || [];

// A task belongs to the signed-in helper when their account email is listed on the assigned person.
// Couples fall back to their own side so "งานของฉัน" still works before any helper is assigned.
export function isMyTask(task, { email = '', role = 'bride', people = [] } = {}) {
  if (task?.assigneeId) {
    const person = people.find(p => p.id === task.assigneeId);
    if (!person) return false;
    const target = normalize(email);
    return Boolean(target && emailTokens(person.contact).includes(target));
  }
  return ['bride', 'groom'].includes(role) && ['both', role].includes(task?.owner);
}
export const sortOptions = { newest: 'Newest first', oldest: 'Oldest first', alphabetical: 'A to Z' };

export function todoSort(userId) {
  try {
    const value = localStorage.getItem('better-weekly-todo-sort:' + userId);
    return Object.hasOwn(sortOptions, value) ? value : 'newest';
  } catch {
    return 'newest';
  }
}

export function saveTodoSort(userId, value) {
  try { localStorage.setItem('better-weekly-todo-sort:' + userId, value); }
  catch {}
}

export function completedTodos(items, search, sort) {
  const query = search.trim().toLocaleLowerCase();
  return items.filter(item =>
    item.completed_at && item.title.toLocaleLowerCase().includes(query)).sort((left, right) => {
    const dateOrder = new Date(right.completed_at) - new Date(left.completed_at) || left.id.localeCompare(right.id);
    if (sort === 'oldest') return -dateOrder;
    if (sort === 'alphabetical') return left.title.localeCompare(right.title, undefined, { sensitivity: 'base' }) || dateOrder;
    return dateOrder;
  });
}

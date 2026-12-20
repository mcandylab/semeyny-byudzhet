const kopecks = value => Math.round((Number(value) || 0) * 100);

export function otherIncomeBalances(income, operations, contributions, accountOperations) {
  const allocatedById = new Map();
  for (const item of [...operations, ...accountOperations]) {
    if (item.type !== "deposit" || !item.other_income) continue;
    allocatedById.set(item.other_income, (allocatedById.get(item.other_income) || 0) + kopecks(item.amount));
  }
  for (const item of contributions) {
    allocatedById.set(item.income, (allocatedById.get(item.income) || 0) + kopecks(item.amount));
  }
  return income.map(item => {
    const allocated = allocatedById.get(item.id) || 0;
    return { ...item, allocated: allocated / 100, remaining: (kopecks(item.amount) - allocated) / 100 };
  });
}

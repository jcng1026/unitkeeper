import { formatDate } from "@unitkeeper/shared";

// Walking skeleton only: the pg-boss scheduler and the daily reminder run arrive in Sprint 4
// (architecture §6.1). For now this proves the worker builds and can use the shared package.
const todayMyt = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kuala_Lumpur" }).format(new Date());
console.log(`UnitKeeper worker started. Business date in Malaysia: ${formatDate(todayMyt)}. No jobs yet.`);

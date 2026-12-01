// Branch computer: an office PC a manager marked for check-in without GPS (desktops guess their place from the
// internet line, often many km off). The key lives only on this PC; the server keeps a hash of it.
const KEY = 'alf_branch_pc';
type Pc = { token: string; branch: string; name: string; id: number };
export function branchPc(): Pc | null { try { const v = JSON.parse(localStorage.getItem(KEY) || 'null'); return v?.token ? v : null; } catch { return null; } }
export function setBranchPc(v: Pc | null) { try { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); } catch { /* blocked */ } }
/** the key sent with check-in / out (undefined when this is not a branch computer) */
export const branchPcToken = () => branchPc()?.token || undefined;

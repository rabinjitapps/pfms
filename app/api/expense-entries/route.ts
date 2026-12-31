import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { getCurrentUserId } from '@/lib/session';
import { fetchAll } from '@/lib/fetchAll';
import { ExpenseEntry, ExpenseSummary } from '@/types';

function currentMonth(): string {
  return new Date().toISOString().slice(0, 7); // YYYY-MM
}

function monthBounds(month: string): { start: string; end: string } {
  const [yearStr, monthStr] = month.split('-');
  const year = Number(yearStr);
  const monthIdx = Number(monthStr) - 1; // 0-indexed
  const start = `${month}-01`;
  // Day 0 of the following month = last day of this month.
  const lastDay = new Date(year, monthIdx + 1, 0).getDate();
  const end = `${month}-${String(lastDay).padStart(2, '0')}`;
  return { start, end };
}

// How many entries each head has, all-time. Prefers a Postgres function that
// returns one small row per head (see database-fix.sql);
// falls back to pulling every entry's category_id if it has not been created yet.
async function loadCategoryUsage(
  userId: string
): Promise<{ data: { category_id: string; uses: number }[] | null; error: unknown }> {
  const rpc = await supabaseAdmin.rpc('expense_category_usage', { p_user_id: userId });
  if (!rpc.error) {
    const rows = ((rpc.data ?? []) as { category_id: string; uses: number | string }[]).map((r) => ({
      category_id: r.category_id,
      uses: Number(r.uses),
    }));
    return { data: rows, error: null };
  }
  const fallback = await fetchAll<{ category_id: string }>((from, to) =>
    supabaseAdmin.from('expense_entries').select('category_id').eq('user_id', userId).order('id').range(from, to)
  );
  if (fallback.error) return { data: null, error: fallback.error };
  const counts = new Map<string, number>();
  for (const r of fallback.data ?? []) {
    counts.set(r.category_id, (counts.get(r.category_id) ?? 0) + 1);
  }
  return { data: [...counts].map(([category_id, uses]) => ({ category_id, uses })), error: null };
}

export async function GET(req: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const monthParam = req.nextUrl.searchParams.get('month');
  const month = monthParam && /^\d{4}-\d{2}$/.test(monthParam) ? monthParam : currentMonth();
  const { start, end } = monthBounds(month);

  const [categoriesRes, entriesRes, monthsRpcRes, carryForwardRpcRes, usageRes] = await Promise.all([
    supabaseAdmin
      .from('expense_categories')
      .select('*')
      .eq('user_id', userId)
      .order('name', { ascending: true }),
    supabaseAdmin
      .from('expense_entries')
      .select('*, category:expense_categories(*), account:bank_accounts(id, name)')
      .eq('user_id', userId)
      .gte('date', start)
      .lte('date', end)
      .order('date', { ascending: false })
      .order('created_at', { ascending: false })
      // Explicit range override — without this, Supabase's default 1000-row
      // select() cap would silently truncate a single month's entries too,
      // for any month busy enough to cross that threshold on its own.
      .range(0, 9999),
    // Distinct months with at least one entry, computed inside Postgres —
    // pulling every entry's date over the network just to dedupe it
    // client-side hit Supabase's default 1000-row select() cap once total
    // entries grew past 1000, silently truncating the available month range.
    supabaseAdmin.rpc('expense_available_months', { p_user_id: userId }),
    // Running balance from every entry strictly before this month, summed
    // inside Postgres for the same reason — the previous select()-then-
    // reduce() approach silently truncated at 1000 rows once a user's
    // history grew past that, which is exactly what broke carry-forward
    // starting around July for accounts with several months of entries.
    supabaseAdmin.rpc('expense_carry_forward', { p_user_id: userId, p_before_date: start }),
    // All-time category_id of every entry, used only to rank heads by how
    // often they're used (most-used first) in the dropdowns below — not
    // scoped to the current month, so the ordering stays stable as you
    // browse between months.
    loadCategoryUsage(userId),
  ]);

  if (categoriesRes.error) {
    console.error('Failed to fetch expense categories:', categoriesRes.error);
    return NextResponse.json({ error: 'Failed to fetch categories' }, { status: 500 });
  }
  if (usageRes.error) {
    console.error('Failed to fetch expense category usage:', usageRes.error);
    return NextResponse.json({ error: 'Failed to fetch categories' }, { status: 500 });
  }
  if (entriesRes.error) {
    console.error('Failed to fetch expense entries:', entriesRes.error);
    return NextResponse.json({ error: 'Failed to fetch entries' }, { status: 500 });
  }
  if (monthsRpcRes.error) {
    console.error('Failed to fetch expense entry months:', monthsRpcRes.error);
    return NextResponse.json({ error: 'Failed to fetch entries' }, { status: 500 });
  }
  if (carryForwardRpcRes.error) {
    console.error('Failed to compute carry-forward balance:', carryForwardRpcRes.error);
    return NextResponse.json({ error: 'Failed to fetch entries' }, { status: 500 });
  }

  const entries = (entriesRes.data ?? []) as unknown as ExpenseEntry[];

  const totalInflow = entries
    .filter((e) => e.direction === 'INFLOW')
    .reduce((sum, e) => sum + Number(e.amount), 0);
  const totalOutflow = entries
    .filter((e) => e.direction === 'OUTFLOW')
    .reduce((sum, e) => sum + Number(e.amount), 0);

  const carryForward = Number(carryForwardRpcRes.data ?? 0);

  const availableMonths = ((monthsRpcRes.data ?? []) as { month: string }[]).map((r) => r.month);
  // Always include the current month, so "today" is always reachable
  // even before the very first entry is logged.
  if (!availableMonths.includes(currentMonth())) {
    availableMonths.push(currentMonth());
  }
  availableMonths.sort();

  // Rank heads by how often they're actually used (all-time entry count),
  // so the dropdowns surface the ones you reach for most instead of making
  // you hunt alphabetically every time. Ties (including zero-use heads)
  // fall back to alphabetical order.
  const usageCounts = new Map<string, number>();
  for (const row of usageRes.data ?? []) {
    usageCounts.set(row.category_id, row.uses);
  }
  const categories = [...(categoriesRes.data ?? [])].sort((a, b) => {
    const countDiff = (usageCounts.get(b.id) ?? 0) - (usageCounts.get(a.id) ?? 0);
    if (countDiff !== 0) return countDiff;
    return a.name.localeCompare(b.name);
  });

  const summary: ExpenseSummary = {
    month,
    availableMonths,
    carryForward,
    totalInflow,
    totalOutflow,
    net: totalInflow - totalOutflow,
    netWithCarryForward: carryForward + totalInflow - totalOutflow,
    categories,
    entries,
  };

  return NextResponse.json(summary);
}

export async function POST(req: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await req.json();
  const { categoryId, direction, date, amount, notes, accountId } = body;

  if (!categoryId || !direction || !date || !amount) {
    return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
  }
  if (direction !== 'INFLOW' && direction !== 'OUTFLOW') {
    return NextResponse.json({ error: 'Direction must be INFLOW or OUTFLOW' }, { status: 400 });
  }

  const amountNum = Number(amount);
  if (!amountNum || amountNum <= 0) {
    return NextResponse.json({ error: 'Amount must be greater than zero' }, { status: 400 });
  }

  // Ownership checks run together (one round trip instead of two).
  // Bank account is optional (an entry can stay unlinked, e.g. cash) — but
  // if one is given, it has to actually belong to this user.
  const [{ data: category }, accountRes] = await Promise.all([
    supabaseAdmin.from('expense_categories').select('id, user_id').eq('id', categoryId).maybeSingle(),
    accountId
      ? supabaseAdmin.from('bank_accounts').select('id, user_id').eq('id', accountId).maybeSingle()
      : Promise.resolve(null),
  ]);

  if (!category || category.user_id !== userId) {
    return NextResponse.json({ error: 'Head not found' }, { status: 404 });
  }

  let resolvedAccountId: string | null = null;
  if (accountId) {
    const account = accountRes?.data;
    if (!account || account.user_id !== userId) {
      return NextResponse.json({ error: 'Bank account not found' }, { status: 404 });
    }
    resolvedAccountId = account.id;
  }

  const roundedAmount = Math.round(amountNum * 100) / 100;

  const { data: entry, error } = await supabaseAdmin
    .from('expense_entries')
    .insert({
      user_id: userId,
      category_id: categoryId,
      direction,
      date,
      amount: roundedAmount,
      notes: notes || null,
      account_id: resolvedAccountId,
    })
    .select('*, category:expense_categories(*)')
    .single();

  if (error || !entry) {
    console.error('Failed to create expense entry:', error);
    return NextResponse.json({ error: 'Failed to save entry' }, { status: 500 });
  }

  // Mirror onto the bank account's own ledger, so the same transaction shows
  // up there too (credit for income, debit for expense) — kept in sync via
  // expense_entry_id rather than duplicated logic in two places.
  if (resolvedAccountId) {
    const { error: mirrorError } = await supabaseAdmin.from('bank_transactions').insert({
      user_id: userId,
      account_id: resolvedAccountId,
      date,
      type: direction === 'INFLOW' ? 'credit' : 'debit',
      amount: roundedAmount,
      description: notes || entry.category?.name || null,
      category: entry.category?.name ?? null,
      transfer_id: null,
      expense_entry_id: entry.id,
    });
    if (mirrorError) {
      console.error('Failed to mirror expense entry into bank transactions:', mirrorError);
      // Undo the entry so the two pages never disagree and a retry can't duplicate it.
      await supabaseAdmin.from('expense_entries').delete().eq('id', entry.id);
      return NextResponse.json({ error: `Bank ledger not saved: ${mirrorError.message}` }, { status: 500 });
    }
  }

  return NextResponse.json({ entry });
}

/** Supabase returns at most 1,000 rows per request, however many are asked for. */
const PAGE_SIZE = 1000;

interface RangeQuery<T> {
  range(from: number, to: number): PromiseLike<{
    data: T[] | null;
    error: unknown;
    count: number | null;
  }>;
}

/**
 * Runs a list query for one page, or for every row when `limit` is -1.
 * The query must end its ordering with a unique column (`id`), or rows can
 * repeat or go missing between pages.
 */
export async function fetchRows<T>(query: RangeQuery<T>, page = 1, limit = -1) {
  if (limit !== -1) {
    const from = (page - 1) * limit;
    const { data, error, count } = await query.range(from, from + limit - 1);
    if (error) throw error;
    return { rows: data ?? [], count: count ?? 0 };
  }

  const rows: T[] = [];
  for (;;) {
    const { data, error, count } = await query.range(rows.length, rows.length + PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE_SIZE) return { rows, count: count ?? rows.length };
  }
}

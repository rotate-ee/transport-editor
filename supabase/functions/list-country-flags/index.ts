import { withSupabase } from 'npm:@supabase/server@1'

const approvalAction = 'country_flag_approve'
const marker = 'country-flag:'

function response(body: Record<string, unknown>, status = 200) {
  return Response.json(body, { status })
}

export default {
  fetch: withSupabase({ auth: 'none' }, async (req, ctx) => {
    if (req.method !== 'GET') return response({ error: 'Method not allowed' }, 405)

    try {
      const { data, error } = await ctx.supabaseAdmin
        .from('staff_log')
        .select('city_name,reason,created_at')
        .eq('action', approvalAction)
        .order('created_at', { ascending: false })
        .limit(1000)

      if (error) {
        console.error('Could not load approved country flags', error)
        return response({ error: 'Could not load approved country flags' }, 500)
      }

      const seen = new Set<string>()
      const flags = (data || []).flatMap(row => {
        if (typeof row.city_name !== 'string' || !row.city_name.startsWith(marker) || typeof row.reason !== 'string') return []
        let country = ''
        try { country = decodeURIComponent(row.city_name.slice(marker.length)).trim() } catch { return [] }
        if (!country || country.length > 100 || seen.has(country.toLocaleLowerCase())) return []
        try {
          const url = new URL(row.reason)
          if (url.protocol !== 'https:') return []
          seen.add(country.toLocaleLowerCase())
          return [{ country, url: url.toString() }]
        } catch {
          return []
        }
      })

      return response({ flags })
    } catch (error) {
      console.error('Could not load approved country flags', error)
      return response({ error: 'Could not load approved country flags' }, 500)
    }
  })
}

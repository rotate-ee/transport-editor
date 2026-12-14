import { withSupabase } from 'npm:@supabase/server@1'

function response(body: Record<string, unknown>, status = 200) {
  return Response.json(body, { status })
}

export default {
  fetch: withSupabase({ auth: 'user' }, async (req, ctx) => {
    if (req.method !== 'POST') return response({ error: 'Method not allowed' }, 405)

    let payload: { username?: unknown }
    try {
      payload = await req.json()
    } catch {
      return response({ error: 'Invalid request' }, 400)
    }

    const username = typeof payload?.username === 'string' ? payload.username.trim() : ''
    if (!/^[A-Za-z0-9_]{3,20}$/.test(username) || username.startsWith('_') || username.endsWith('_') || (username.match(/_/g) || []).length > 1) {
      return response({ error: 'Invalid username' }, 400)
    }

    const userId = ctx.userClaims?.id
    if (!userId) return response({ error: 'Authentication required' }, 401)

    try {
      const admin = ctx.supabaseAdmin
      const { data: matches, error: lookupError } = await admin
        .from('profiles')
        .select('id,username')
        .ilike('username', username)
        .limit(20)

      if (lookupError) {
        console.error('Could not check username availability', lookupError)
        return response({ error: 'Could not check username availability' }, 500)
      }

      if ((matches || []).some(profile => profile.id !== userId && String(profile.username || '').toLocaleLowerCase() === username.toLocaleLowerCase())) {
        return response({ error: 'Username is already taken' }, 409)
      }

      const { data, error } = await admin
        .from('profiles')
        .update({ username })
        .eq('id', userId)
        .select('id,username')
        .maybeSingle()

      if (error) {
        console.error('Could not update username', error)
        if (error.code === '23505' || /duplicate|unique/i.test(error.message || '')) {
          return response({ error: 'Username is already taken' }, 409)
        }
        return response({ error: 'Could not update username' }, 500)
      }

      if (!data) return response({ error: 'Profile not found' }, 404)
      return response({ ok: true, username: data.username })
    } catch (error) {
      console.error('Could not change username', error)
      return response({ error: 'Could not update username' }, 500)
    }
  })
}

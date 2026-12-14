import { withSupabase } from 'npm:@supabase/server@1'

const requestPrefix = '[COUNTRY_FLAG_REQUEST]'

function response(body: Record<string, unknown>, status = 200) {
  return Response.json(body, { status })
}

export default {
  fetch: withSupabase({ auth: 'user' }, async (req, ctx) => {
    if (req.method !== 'POST') return response({ error: 'Method not allowed' }, 405)

    let payload: { country?: unknown; path?: unknown }
    try {
      payload = await req.json()
    } catch {
      return response({ error: 'Invalid request' }, 400)
    }
    if (!payload || typeof payload !== 'object') return response({ error: 'Invalid request' }, 400)

    const country = typeof payload.country === 'string' ? payload.country.trim() : ''
    const path = typeof payload.path === 'string' ? payload.path : ''
    const userId = ctx.userClaims?.id
    if (!userId) return response({ error: 'Authentication required' }, 401)
    const filePrefix = `${userId}/country-flags/`
    const fileName = path.startsWith(filePrefix) ? path.slice(filePrefix.length) : ''
    if (!country || country.length > 100 || !/^[0-9]+_[a-z0-9]+\.(png|jpg|webp)$/i.test(fileName)) {
      return response({ error: 'Invalid flag request' }, 400)
    }

    let adminClient: typeof ctx.supabaseAdmin | null = null
    try {
      adminClient = ctx.supabaseAdmin
      const discardUpload = async () => {
        const { error } = await adminClient!.storage.from('photos').remove([path])
        if (error) console.error('Could not clean up flag upload', error)
      }
      const { data: file, error: fileError } = await adminClient.storage.from('photos').download(path)
      if (fileError || !file) {
        console.error('Could not read uploaded flag', fileError)
        return response({ error: 'Uploaded flag was not found', stage: 'storage_read' }, 400)
      }
      if (file.size > 5 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
        await discardUpload()
        return response({ error: 'Flag must be PNG, JPG, or WEBP up to 5 MB', stage: 'file_validation' }, 400)
      }

      const [{ data: profile, error: profileError }, { data: admins, error: adminsError }] = await Promise.all([
        adminClient.from('profiles').select('username').eq('id', userId).maybeSingle(),
        adminClient.from('profiles').select('id').in('role', ['owner', 'admin'])
      ])
      if (profileError || adminsError) {
        console.error('Could not load flag request recipients', profileError || adminsError)
        await discardUpload()
        return response({ error: 'Could not find administrators', stage: 'admin_lookup' }, 500)
      }

      const recipients = [...new Set((admins || []).map(row => row.id).filter(Boolean))]
      if (!recipients.length) {
        await discardUpload()
        return response({ error: 'No administrators found', stage: 'admin_lookup' }, 404)
      }

      const request = {
        id: crypto.randomUUID(),
        country,
        path,
        author_id: userId,
        author_name: profile?.username || String(ctx.userClaims?.userMetadata?.username || 'Користувач').slice(0, 100),
        created_at: new Date().toISOString()
      }
      const message = requestPrefix + encodeURIComponent(JSON.stringify(request))
      const { error: insertError } = await adminClient.from('notifications').insert(
        recipients.map(user_id => ({ user_id, message }))
      )
      if (insertError) {
        console.error('Could not create flag request notifications', insertError)
        await discardUpload()
        return response({ error: 'Could not send the flag for review', stage: 'notification_insert' }, 500)
      }

      return response({ ok: true, request_id: request.id })
    } catch (error) {
      console.error('Could not submit country flag request', error)
      if (adminClient) {
        const { error: cleanupError } = await adminClient.storage.from('photos').remove([path])
        if (cleanupError) console.error('Could not clean up flag upload', cleanupError)
      }
      return response({ error: 'Could not send the flag for review', stage: 'internal' }, 500)
    }
  })
}

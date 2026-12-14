import { withSupabase } from 'npm:@supabase/server@1'

const reportTypes = {
  low_quality: 'Низька якість фото',
  inaccuracy: 'Неточність у даних фото',
  rule_violation: 'Порушення правил'
} as const

function response(body: Record<string, unknown>, status = 200) {
  return Response.json(body, { status })
}

export default {
  fetch: withSupabase({ auth: 'user' }, async (req, ctx) => {
    if (req.method !== 'POST') return response({ error: 'Method not allowed' }, 405)

    let payload: { photo_id?: unknown; type?: unknown; reason?: unknown }
    try {
      payload = await req.json()
    } catch {
      return response({ error: 'Invalid request' }, 400)
    }

    const userId = ctx.userClaims?.id
    if (!userId) return response({ error: 'Authentication required' }, 401)
    const photoId = typeof payload?.photo_id === 'string' ? payload.photo_id : ''
    const type = typeof payload?.type === 'string' && Object.prototype.hasOwnProperty.call(reportTypes, payload.type) ? payload.type as keyof typeof reportTypes : null
    const reason = typeof payload?.reason === 'string' ? payload.reason.trim() : ''
    if (!photoId || !type || !reason || reason.length > 500) return response({ error: 'Invalid report' }, 400)

    try {
      const admin = ctx.supabaseAdmin
      const [{ data: photo, error: photoError }, { data: profile, error: profileError }, { data: admins, error: adminsError }] = await Promise.all([
        admin.from('photos').select('id,owner_id,path,status,city_name,model,plate_no,fleet_no').eq('id', photoId).maybeSingle(),
        admin.from('profiles').select('username').eq('id', userId).maybeSingle(),
        admin.from('profiles').select('id').in('role', ['owner', 'admin'])
      ])

      if (photoError || profileError || adminsError) {
        console.error('Could not load photo report data', photoError || profileError || adminsError)
        return response({ error: 'Could not load report data' }, 500)
      }
      if (!photo || photo.status !== 'approved' || photo.owner_id === userId) return response({ error: 'Photo cannot be reported' }, 404)

      const recipients = [...new Set((admins || []).map(row => row.id).filter(id => id && id !== userId))]
      if (!recipients.length) return response({ error: 'No administrators found' }, 404)

      const author = String(profile?.username || ctx.userClaims?.userMetadata?.username || 'Користувач').slice(0, 100)
      const vehicle = [photo.model, photo.plate_no || photo.fleet_no].filter(Boolean).join(' · ')
      const photoUrl = admin.storage.from('photos').getPublicUrl(photo.path).data.publicUrl
      const message = `Скарга на фото: ${reportTypes[type]}. Фото #${photo.id}; ${photo.city_name || 'місто не вказано'}${vehicle ? ' · ' + vehicle : ''}. Від: ${author}. Причина: ${reason} [[OPEN_PHOTO_URL:${encodeURIComponent(photoUrl)}]]`
      const { error: insertError } = await admin.from('notifications').insert(recipients.map(user_id => ({ user_id, message })))
      if (insertError) {
        console.error('Could not send photo report to administrators', insertError)
        return response({ error: 'Could not send report' }, 500)
      }
      return response({ ok: true })
    } catch (error) {
      console.error('Could not submit photo report', error)
      return response({ error: 'Could not send report' }, 500)
    }
  })
}

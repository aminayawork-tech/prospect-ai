import { createClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
)

// POST: Sync emails from Chrome extension
export async function POST(request) {
  try {
    const { apiKey, emails, prospect } = await request.json()

    // Verify user via API key (stored in extension settings)
    // For MVP, we use Supabase anon key + user_id directly
    // In production, implement proper auth tokens

    if (!emails?.length) {
      return NextResponse.json({ error: 'No emails provided' }, { status: 400 })
    }

    // Upsert prospect
    let prospectId = null
    if (prospect?.company || prospect?.name) {
      const { data: existingProspect } = await supabase
        .from('prospects')
        .select('id')
        .eq('company', prospect.company || '')
        .eq('email', prospect.email || '')
        .single()

      if (existingProspect) {
        prospectId = existingProspect.id
        await supabase.from('prospects').update({
          name: prospect.name || existingProspect.name,
          website: prospect.website,
          industry: prospect.industry,
        }).eq('id', prospectId)
      } else {
        const { data: newProspect } = await supabase
          .from('prospects')
          .insert({
            name: prospect.name,
            company: prospect.company,
            email: prospect.email,
            website: prospect.website,
            industry: prospect.industry,
          })
          .select('id')
          .single()
        prospectId = newProspect?.id
      }
    }

    // Insert emails
    const emailRows = emails.map((e, i) => ({
      prospect_id: prospectId,
      prospect_name: prospect?.name || '',
      prospect_company: prospect?.company || '',
      prospect_email: prospect?.email || '',
      goal: e.goal || '',
      subject: e.subject || '',
      body: e.body || '',
      version_number: i + 1,
      status: e.status || 'draft',
    }))

    const { data, error } = await supabase.from('emails').insert(emailRows).select('id')

    if (error) throw error

    return NextResponse.json({ success: true, count: data.length, prospect_id: prospectId })
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 500 })
  }
}

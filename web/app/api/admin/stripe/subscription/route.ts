import { NextResponse } from "next/server";
import { z } from "zod";
import type Stripe from "stripe";
import { auth } from "@/lib/auth";
import { getStripeClient } from "@/lib/stripe";

/**
 * POST /api/admin/stripe/subscription
 *
 * Operaciones puntuales sobre la suscripción activa de un alumno, por
 * email (caso fin del Dúo Annette/Gastón, Gelfis 2026-11-02):
 *
 *   { action: "inspect", email }
 *       → customer, suscripción activa, saldo del customer y últimas facturas.
 *   { action: "set_price", email, amountCents, nickname? }
 *       → cambia el ítem de la suscripción a un price recurrente mensual
 *         de ese importe (reutiliza uno existente o lo crea), SIN prorrateo
 *         y sin mover el ancla: el nuevo importe se cobra en la próxima
 *         renovación.
 *   { action: "cancel", email, atPeriodEnd? }
 *       → cancela la suscripción (inmediata por defecto; no reembolsa).
 *   { action: "open_invoices", email }
 *       → facturas ABIERTAS (impagadas) del cliente con su enlace de pago
 *         (hosted_invoice_url), intentos y próximo reintento. No exige una
 *         suscripción "active": sirve justo cuando está past_due (cobro
 *         fallido) y hay que mandarle el enlace al alumno. Solo lectura.
 *   { action: "void_invoices", invoiceIds }
 *       → ANULA facturas abiertas que no son deuda real (restos de
 *         suscripciones ya canceladas). Solo anula si la factura está
 *         "open" y su suscripción NO está viva (active/past_due/trialing/
 *         unpaid/paused): una factura de una suscripción en curso es un
 *         cobro pendiente de verdad y no se toca. No mueve dinero.
 *   { action: "pause", email, voidOpenInvoices? }
 *       → PAUSA DE COBRO (Gelfis 2026-12-01, pausa de María Sánchez):
 *         pause_collection { behavior: "void" } sin fecha de fin — Stripe
 *         no intenta cobrar nada mientras dure; las facturas que genere se
 *         anulan solas. Con voidOpenInvoices (por defecto true) anula
 *         también las facturas ya abiertas de ESA suscripción (la cuota del
 *         mes que no va a usar). No mueve dinero ni reembolsa.
 *   { action: "resume", email, chargeNow? }
 *       → quita la pausa. Con chargeNow (por defecto true) el ciclo vuelve
 *         a empezar HOY y se cobra la cuota ahora (billing_cycle_anchor=now,
 *         sin prorrateo): el alumno paga al volver, antes de sus clases.
 *   { action: "history", email }
 *       → historial completo del cliente para auditorías: suscripciones
 *         (todas), facturas (todas, con su estado) y cargos (con reembolsos
 *         y descripción). Solo lectura.
 *
 * Auth: admin/superadmin o Bearer CRON_SECRET (las claves de Stripe solo
 * viven en Vercel).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("inspect"),   account: z.enum(["us", "de"]).default("us"), email: z.string().email() }),
  z.object({ action: z.literal("open_invoices"), account: z.enum(["us", "de"]).default("us"), email: z.string().email() }),
  z.object({ action: z.literal("history"),   account: z.enum(["us", "de"]).default("us"), email: z.string().email() }),
  z.object({ action: z.literal("void_invoices"), account: z.enum(["us", "de"]).default("us"),
             invoiceIds: z.array(z.string().regex(/^in_[A-Za-z0-9]+$/)).min(1).max(20) }),
  z.object({ action: z.literal("charge"),    account: z.enum(["us", "de"]).default("us"), chargeId: z.string().regex(/^(ch|py)_[A-Za-z0-9]+$/) }),
  z.object({ action: z.literal("set_price"), account: z.enum(["us", "de"]).default("us"), email: z.string().email(),
             amountCents: z.number().int().min(1000).max(200_000), nickname: z.string().trim().min(1).max(80).optional() }),
  z.object({ action: z.literal("pause"),     account: z.enum(["us", "de"]).default("us"), email: z.string().email(),
             voidOpenInvoices: z.boolean().default(true) }),
  z.object({ action: z.literal("resume"),    account: z.enum(["us", "de"]).default("us"), email: z.string().email(),
             chargeNow: z.boolean().default(true) }),
  z.object({ action: z.literal("cancel"),    account: z.enum(["us", "de"]).default("us"), email: z.string().email(),
             atPeriodEnd: z.boolean().default(false) }),
]);

async function authorised(req: Request): Promise<boolean> {
  const bearer = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
  if (process.env.CRON_SECRET && bearer === process.env.CRON_SECRET) return true;
  const session = await auth();
  const role = (session?.user as { role?: string } | undefined)?.role;
  return role === "admin" || role === "superadmin";
}

async function findActive(stripe: Stripe, email: string): Promise<{ customer: Stripe.Customer; sub: Stripe.Subscription } | null> {
  const customers = await stripe.customers.list({ email, limit: 5 });
  for (const c of customers.data) {
    const subs = await stripe.subscriptions.list({ customer: c.id, status: "active", limit: 5 });
    if (subs.data.length > 0) return { customer: c, sub: subs.data[0] };
  }
  return null;
}

/** Suscripción en curso (incluye past_due/unpaid: un cobro fallido no la "desactiva"). */
async function findLive(stripe: Stripe, email: string): Promise<{ customer: Stripe.Customer; sub: Stripe.Subscription } | null> {
  const customers = await stripe.customers.list({ email, limit: 5 });
  for (const c of customers.data) {
    const subs = await stripe.subscriptions.list({ customer: c.id, status: "all", limit: 10 });
    const live = subs.data.find(x => ["active", "past_due", "unpaid", "trialing"].includes(x.status));
    if (live) return { customer: c, sub: live };
  }
  return null;
}

function periodEnd(sub: Stripe.Subscription): string | null {
  const item = sub.items.data[0];
  const sec = (item as unknown as { current_period_end?: number })?.current_period_end
    ?? (sub as unknown as { current_period_end?: number }).current_period_end ?? null;
  return sec ? new Date(sec * 1000).toISOString().slice(0, 10) : null;
}

export async function POST(req: Request) {
  if (!(await authorised(req))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "validation_failed", details: parsed.error.flatten() }, { status: 400 });
  const b = parsed.data;

  let stripe: Stripe;
  try { stripe = getStripeClient(b.account); }
  catch { return NextResponse.json({ error: "stripe_not_configured", account: b.account }, { status: 503 }); }

  try {
    if (b.action === "open_invoices") {
      const customers = await stripe.customers.list({ email: b.email, limit: 5 });
      const out: Array<Record<string, unknown>> = [];
      for (const c of customers.data) {
        const subs = await stripe.subscriptions.list({ customer: c.id, status: "all", limit: 5 });
        const invoices = await stripe.invoices.list({ customer: c.id, status: "open", limit: 10 });
        for (const i of invoices.data) {
          const next = (i as unknown as { next_payment_attempt?: number | null }).next_payment_attempt ?? null;
          out.push({
            customerId: c.id, invoiceId: i.id, number: i.number, amountDueCents: i.amount_due, currency: i.currency,
            created: new Date(i.created * 1000).toISOString(),
            attemptCount: i.attempt_count,
            nextPaymentAttempt: next ? new Date(next * 1000).toISOString() : null,
            hostedInvoiceUrl: i.hosted_invoice_url ?? null,
          });
        }
        if (invoices.data.length === 0) out.push({ customerId: c.id, invoiceId: null, subscriptions: subs.data.map(x => ({ id: x.id, status: x.status })) });
      }
      return NextResponse.json({ ok: true, email: b.email, customers: customers.data.length, openInvoices: out.filter(o => o.invoiceId), other: out.filter(o => !o.invoiceId) });
    }

    if (b.action === "pause" || b.action === "resume") {
      const found = await findLive(stripe, b.email);
      if (!found) return NextResponse.json({ ok: false, error: "no_live_subscription" }, { status: 404 });
      const { sub } = found;
      if (b.action === "pause") {
        const voided: Array<Record<string, unknown>> = [];
        if (b.voidOpenInvoices) {
          const open = await stripe.invoices.list({ subscription: sub.id, status: "open", limit: 10 });
          for (const inv of open.data) {
            const v = await stripe.invoices.voidInvoice(inv.id!);
            voided.push({ id: inv.id, number: inv.number, amountDueCents: inv.amount_due, created: new Date(inv.created * 1000).toISOString().slice(0, 10), status: v.status });
          }
        }
        const upd = await stripe.subscriptions.update(sub.id, { pause_collection: { behavior: "void" } });
        return NextResponse.json({ ok: true, subscriptionId: sub.id, status: upd.status, pause: upd.pause_collection, periodEnd: periodEnd(upd), voided });
      }
      const upd = await stripe.subscriptions.update(sub.id, b.chargeNow
        ? { pause_collection: "", billing_cycle_anchor: "now", proration_behavior: "none" }
        : { pause_collection: "" });
      const latest = upd.latest_invoice ? await stripe.invoices.retrieve(String(typeof upd.latest_invoice === "string" ? upd.latest_invoice : upd.latest_invoice.id)) : null;
      return NextResponse.json({ ok: true, subscriptionId: sub.id, status: upd.status, pause: upd.pause_collection, periodEnd: periodEnd(upd),
        latestInvoice: latest ? { id: latest.id, status: latest.status, amountDueCents: latest.amount_due, amountPaidCents: latest.amount_paid } : null });
    }

    if (b.action === "void_invoices") {
      const LIVE = new Set(["active", "past_due", "trialing", "unpaid", "paused", "incomplete"]);
      const results: Array<Record<string, unknown>> = [];
      for (const id of b.invoiceIds) {
        try {
          const inv = await stripe.invoices.retrieve(id);
          const subId = (inv as unknown as { parent?: { subscription_details?: { subscription?: string } } }).parent?.subscription_details?.subscription
            ?? (inv as unknown as { subscription?: string | null }).subscription ?? null;
          const base = { id, number: inv.number, amountDueCents: inv.amount_due, created: new Date(inv.created * 1000).toISOString().slice(0, 10) };
          if (inv.status !== "open") { results.push({ ...base, ok: false, status: inv.status, reason: "no está abierta" }); continue; }
          if (subId) {
            const sub = await stripe.subscriptions.retrieve(subId);
            if (LIVE.has(sub.status)) { results.push({ ...base, ok: false, status: inv.status, reason: `su suscripción sigue viva (${sub.status})` }); continue; }
          }
          const voided = await stripe.invoices.voidInvoice(id);
          results.push({ ...base, ok: voided.status === "void", status: voided.status });
        } catch (e) {
          results.push({ id, ok: false, reason: e instanceof Error ? e.message : "error" });
        }
      }
      return NextResponse.json({ ok: results.every(r => r.ok), results });
    }

    if (b.action === "charge") {
      // Detalle de un cargo concreto (qué se compró): para pagos únicos de
      // clientes cuyo email en Stripe no coincide con el de la plataforma.
      const ch = await stripe.charges.retrieve(b.chargeId, { expand: ["customer", "payment_intent"] });
      const pi = typeof ch.payment_intent === "object" && ch.payment_intent ? ch.payment_intent : null;
      let session: Record<string, unknown> | null = null;
      if (pi) {
        const sessions = await stripe.checkout.sessions.list({ payment_intent: pi.id, limit: 1 });
        const cs = sessions.data[0];
        if (cs) {
          const items = await stripe.checkout.sessions.listLineItems(cs.id, { limit: 10 });
          session = {
            id: cs.id, mode: cs.mode, amountTotalCents: cs.amount_total, paymentLink: cs.payment_link ?? null, metadata: cs.metadata,
            customerEmail: cs.customer_details?.email ?? null, customerName: cs.customer_details?.name ?? null,
            items: items.data.map(i => ({ description: i.description, quantity: i.quantity, amountTotalCents: i.amount_total })),
          };
        }
      }
      const cust = typeof ch.customer === "object" && ch.customer && !("deleted" in ch.customer && ch.customer.deleted) ? ch.customer as Stripe.Customer : null;
      return NextResponse.json({
        ok: true,
        charge: {
          id: ch.id, created: new Date(ch.created * 1000).toISOString(), amountCents: ch.amount, refundedCents: ch.amount_refunded, status: ch.status,
          description: ch.description, statementDescriptor: ch.calculated_statement_descriptor, metadata: ch.metadata,
          billingName: ch.billing_details?.name ?? null, billingEmail: ch.billing_details?.email ?? null, receiptEmail: ch.receipt_email ?? null,
        },
        customer: cust ? { id: cust.id, name: cust.name, email: cust.email } : (typeof ch.customer === "string" ? { id: ch.customer } : null),
        paymentIntent: pi ? { id: pi.id, description: pi.description, metadata: pi.metadata } : null,
        session,
      });
    }

    if (b.action === "history") {
      const day = (sec?: number | null) => (sec ? new Date(sec * 1000).toISOString().slice(0, 10) : null);
      const customers = await stripe.customers.list({ email: b.email, limit: 10 });
      const out: Array<Record<string, unknown>> = [];
      for (const c of customers.data) {
        const [subs, invoices, charges] = await Promise.all([
          stripe.subscriptions.list({ customer: c.id, status: "all", limit: 20 }),
          stripe.invoices.list({ customer: c.id, limit: 60 }),
          stripe.charges.list({ customer: c.id, limit: 60 }),
        ]);
        out.push({
          customerId: c.id, name: c.name, created: day(c.created), balanceCents: c.balance,
          subscriptions: subs.data.map(x => ({
            id: x.id, status: x.status, created: day(x.created), canceledAt: day(x.canceled_at), endedAt: day(x.ended_at),
            cancelAt: day(x.cancel_at), cancelReason: x.cancellation_details?.reason ?? null, cancelComment: x.cancellation_details?.comment ?? null,
            amountCents: x.items.data[0]?.price.unit_amount ?? null, interval: x.items.data[0]?.price.recurring?.interval ?? null,
            nickname: x.items.data[0]?.price.nickname ?? null, pause: x.pause_collection ?? null, metadata: x.metadata,
          })),
          invoices: invoices.data.map(i => ({
            id: i.id, number: i.number, status: i.status, created: day(i.created), amountDueCents: i.amount_due, amountPaidCents: i.amount_paid,
            attempts: i.attempt_count, billingReason: i.billing_reason,
            subscription: (i as unknown as { parent?: { subscription_details?: { subscription?: string } } }).parent?.subscription_details?.subscription
              ?? (i as unknown as { subscription?: string | null }).subscription ?? null,
            line: i.lines.data[0]?.description ?? null,
          })),
          charges: charges.data.map(ch => ({
            id: ch.id, created: day(ch.created), amountCents: ch.amount, refundedCents: ch.amount_refunded, status: ch.status, paid: ch.paid,
            description: ch.description, failure: ch.failure_code ?? null, metadata: ch.metadata,
            invoice: (ch as unknown as { invoice?: string | null }).invoice ?? null,
          })),
        });
      }
      return NextResponse.json({ ok: true, email: b.email, account: b.account, customers: out });
    }

    const found = await findActive(stripe, b.email);
    if (!found) return NextResponse.json({ error: "active_subscription_not_found", email: b.email }, { status: 404 });
    const { customer, sub } = found;
    const item = sub.items.data[0];

    if (b.action === "inspect") {
      const invoices = await stripe.invoices.list({ customer: customer.id, limit: 6 });
      return NextResponse.json({
        ok: true,
        customerId: customer.id,
        balanceCents: customer.balance,
        subscription: {
          id: sub.id, status: sub.status, cancelAtPeriodEnd: sub.cancel_at_period_end,
          priceId: item.price.id, amountCents: item.price.unit_amount, nickname: item.price.nickname,
          interval: item.price.recurring?.interval, currentPeriodEnd: periodEnd(sub), metadata: sub.metadata,
        },
        invoices: invoices.data.map(i => ({
          id: i.id, status: i.status, amountPaidCents: i.amount_paid, amountDueCents: i.amount_due,
          created: new Date(i.created * 1000).toISOString().slice(0, 10),
          paymentIntent: (i as unknown as { payment_intent?: string | { id: string } | null }).payment_intent ?? null,
        })),
      });
    }

    if (b.action === "set_price") {
      const prices = await stripe.prices.list({ active: true, type: "recurring", limit: 100 });
      let price = prices.data.find(p =>
        p.unit_amount === b.amountCents && p.currency === "eur" &&
        p.recurring?.interval === "month" && p.recurring?.interval_count === 1 &&
        (!b.nickname || (p.nickname ?? "").toLowerCase().includes(b.nickname.toLowerCase())),
      ) ?? null;
      let created = false;
      if (!price) {
        const product = await stripe.products.create({ name: b.nickname ?? `Plan ${(b.amountCents / 100).toFixed(0)} €/mes` });
        price = await stripe.prices.create({
          product: product.id, unit_amount: b.amountCents, currency: "eur",
          recurring: { interval: "month" }, nickname: b.nickname ?? `Plan ${(b.amountCents / 100).toFixed(0)}/mes`,
        });
        created = true;
      }
      const already = item.price.id === price.id;
      if (!already) {
        await stripe.subscriptions.update(sub.id, {
          items: [{ id: item.id, price: price.id }],
          proration_behavior: "none",
        });
      }
      return NextResponse.json({
        ok: true, subscriptionId: sub.id, previousPriceId: item.price.id, previousAmountCents: item.price.unit_amount,
        newPriceId: price.id, newAmountCents: price.unit_amount, priceCreated: created, priceChanged: !already,
        balanceCents: customer.balance, nextRenewal: periodEnd(sub),
      });
    }

    // cancel
    if (b.atPeriodEnd) {
      const upd = await stripe.subscriptions.update(sub.id, { cancel_at_period_end: true });
      return NextResponse.json({ ok: true, subscriptionId: sub.id, status: upd.status, cancelAtPeriodEnd: true, endsOn: periodEnd(sub) });
    }
    const cancelled = await stripe.subscriptions.cancel(sub.id, { prorate: false });
    return NextResponse.json({ ok: true, subscriptionId: sub.id, status: cancelled.status, cancelledAt: cancelled.canceled_at ? new Date(cancelled.canceled_at * 1000).toISOString() : null });
  } catch (e) {
    return NextResponse.json({ error: "exception", message: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

declare const Deno: any;

// Google Pay through PayPal. Actions:
//   status  - is this function configured, and for which PayPal client ID
//   create  - create a PayPal order at the price stored in the database
//   capture - take the payment, then unlock the course
// The buyer always comes from the login token, never from the request body.

const PAYPAL_API = "https://api-m.paypal.com";
const CURRENCY = "USD";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type"
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" }
  });

// Errors whose message is safe and useful to show to the buyer.
class PublicError extends Error {}

async function paypal(path: string, token: string, init: { method?: string; body?: unknown; requestId?: string } = {}) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    Prefer: "return=representation"
  };
  // Repeating a call with the same request ID never charges twice.
  if (init.requestId) headers["PayPal-Request-Id"] = init.requestId;

  const res = await fetch(`${PAYPAL_API}${path}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error("PayPal error", path, res.status, data?.name, data?.debug_id, JSON.stringify(data?.details ?? ""));
    throw new PublicError(
      res.status === 422 ? "PayPal declined this payment. Please try another card." : "PayPal is unavailable. Please try again."
    );
  }
  return data;
}

async function getAccessToken(clientId: string, clientSecret: string): Promise<string> {
  const res = await fetch(`${PAYPAL_API}/v1/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: "grant_type=client_credentials"
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new Error(`PayPal login failed (${res.status})`);
  return data.access_token;
}

// Proves that this function created the order, for this buyer and this course.
async function sign(value: string, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(value)));
  return Array.from(mac.slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
}

// PayPal's 3D Secure result. No result means the card did not need the check.
function passed3DS(order: any): boolean {
  const result = order.payment_source?.google_pay?.card?.authentication_result;
  if (!result) return true;
  if (result.liability_shift === "POSSIBLE" || result.liability_shift === "YES") return true;
  return result.liability_shift === "NO" && ["N", "U", "B"].includes(result.three_d_secure?.enrollment_status);
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const clientId = Deno.env.get("PAYPAL_CLIENT_ID");
    const clientSecret = Deno.env.get("PAYPAL_CLIENT_SECRET");
    const dbUrl = Deno.env.get("DATABASE_URL") || Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("DATABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!clientId || !clientSecret || !dbUrl || !serviceKey) throw new Error("Payment secrets are not set");

    const { action, courseId, orderID } = await req.json();

    if (action === "status") return json({ enabled: true, clientId });

    const db = createClient(dbUrl, serviceKey);
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: auth, error: authError } = await db.auth.getUser(jwt);
    if (authError || !auth?.user) return json({ error: "Please log in to make a purchase." }, 401);
    const userId: string = auth.user.id;

    const loadCourse = async (id: string) => {
      const { data, error } = await db.from("courses").select("id, title, price").eq("id", id).eq("is_published", true).maybeSingle();
      if (error) throw error;
      if (!data) throw new PublicError("Course not found");
      return data;
    };
    const ownsCourse = async (id: string) => {
      const { data, error } = await db.from("user_courses").select("course_id").eq("user_id", userId).eq("course_id", id).limit(1);
      if (error) throw error;
      return data.length > 0;
    };

    if (action === "create") {
      if (typeof courseId !== "string") throw new PublicError("Missing course");
      const course = await loadCourse(courseId);
      const price = Number(course.price);
      if (!(price > 0)) throw new PublicError("This course is free");
      if (await ownsCourse(course.id)) throw new PublicError("You already own this course");

      const token = await getAccessToken(clientId, clientSecret);
      const reference = `${userId}:${course.id}`;
      const order = await paypal("/v2/checkout/orders", token, {
        method: "POST",
        requestId: crypto.randomUUID(),
        body: {
          intent: "CAPTURE",
          purchase_units: [{
            amount: { currency_code: CURRENCY, value: price.toFixed(2) },
            description: String(course.title ?? "Grecko course").slice(0, 120),
            custom_id: `${reference}:${await sign(reference, clientSecret)}`
          }],
          payment_source: {
            google_pay: { attributes: { verification: { method: "SCA_WHEN_REQUIRED" } } }
          }
        }
      });
      return json({ orderID: order.id });
    }

    if (action === "capture") {
      if (typeof orderID !== "string" || !/^[A-Z0-9]{5,40}$/i.test(orderID)) throw new PublicError("Missing order");
      const token = await getAccessToken(clientId, clientSecret);
      let order = await paypal(`/v2/checkout/orders/${orderID}`, token);

      // The order must be one this function created for this buyer.
      const [orderUser, orderCourse, signature] = String(order.purchase_units?.[0]?.custom_id ?? "").split(":");
      if (orderUser !== userId || !orderCourse || signature !== await sign(`${orderUser}:${orderCourse}`, clientSecret)) {
        throw new PublicError("This payment does not belong to your account");
      }

      // Check the price before taking any money.
      const course = await loadCourse(orderCourse);
      const amount = order.purchase_units[0].amount;
      if (order.purchase_units.length !== 1 || amount?.currency_code !== CURRENCY || Number(amount.value) !== Number(Number(course.price).toFixed(2))) {
        throw new PublicError("The course price has changed. Please start again.");
      }

      if (order.status !== "COMPLETED") {
        if (order.status !== "APPROVED") throw new PublicError("The payment was not approved");
        if (!passed3DS(order)) throw new PublicError("Your bank could not verify this card. Please try another card.");
        order = await paypal(`/v2/checkout/orders/${orderID}/capture`, token, {
          method: "POST",
          requestId: `capture-${orderID}`,
          body: {}
        });
      }

      const capture = order.purchase_units?.[0]?.payments?.captures?.[0];
      if (capture?.status === "PENDING") {
        throw new PublicError("PayPal is still reviewing this payment. Please don't pay again, and contact support.");
      }
      if (order.status !== "COMPLETED" || capture?.status !== "COMPLETED") throw new PublicError("The payment did not go through");

      if (!(await ownsCourse(orderCourse))) {
        const { error } = await db.from("user_courses").insert({ user_id: userId, course_id: orderCourse });
        if (error) throw error;
      }
      return json({ success: true });
    }

    throw new PublicError("Unknown action");
  } catch (error: any) {
    if (error instanceof PublicError) return json({ error: error.message }, 400);
    console.error("Google Pay error:", error?.message ?? error);
    return json({ error: "Something went wrong with the payment. Please try again." }, 500);
  }
});

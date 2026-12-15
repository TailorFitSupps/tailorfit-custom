/*
 * Tailor Fit — Custom Supplement Builder
 * Readable source-of-truth. Host on GitHub + jsDelivr and reference from Webflow:
 *   <script src="https://cdn.jsdelivr.net/gh/<user>/<repo>@<tag>/custom-supplement.js" defer></script>
 *
 * v2.1.0: group renames (CAT_ORDER: Specialty Ingredients, Amino Acids, Creatine) and a date-gated California note on the
 *   Creatine Monohydrate card (preview flag ?tf_ca_guard_test=1). The Ancient Sea Salt 0.3 g slider minimum is a CMS value, not script.
 * Behavior matches the original, with three fixes applied:
 *   1. The "Choose a Flavor" <option> string is now a backtick template (was a broken split string).
 *   2. The add-to-cart click handler no longer shadows the element map (`e` -> `ev`).
 *   3. Two `SameSite:Lax` cookie typos corrected to `SameSite=Lax`.
 */

// ---------- Config ----------
const NETLIFY_FUNCTION_URL = 'https://userpresets.netlify.app/.netlify/functions/foxy-presets';
const FOXY_PORTAL_SETTINGS_URL = 'https://tailorfit.foxycart.com/customer_portal_settings';
const FOXY_PORTAL_BASE_URL = 'https://tailorfit.foxycart.com/s/customer/';
const FOXY_SSO_FUNCTION_URL = 'https://userpresets.netlify.app/.netlify/functions/foxy-sso';
const FOXY_LAST_ORDER_FUNCTION_URL = 'https://userpresets.netlify.app/.netlify/functions/foxy-last-order';
// HMAC cart signing (secret stays on Netlify). On failure/timeout: show try-again near Add to Cart; never send an unsigned link.
const FOXY_SIGN_CART_FUNCTION_URL = 'https://userpresets.netlify.app/.netlify/functions/foxy-sign-cart';

const SERVINGS = 30; // servings per tub: converts per-serving dosage -> total powder weight
const GRAMS_PER_LB = 453.59237; // Foxy weight_uom is LBS
/**
 * Empty pouch/tub + label (grams). Placeholder — Bret still needs to confirm the real empty-container weight.
 * SYNC: must match UserPresets `netlify/functions/foxy-sign-cart.js` PACKAGING_GRAMS (dual copy; no shared package).
 * See tests/PACKAGING_GRAMS.sync.md in both repos. Change both in the same release / tag+function deploy.
 */
const PACKAGING_GRAMS = 21;

// Cart line identity for custom builds. Customer-facing only — never encode
// ingredient CMS categories (Energy & Focus, etc.) into name/code.
// Do not send item_category (Foxy treats it as a visible custom option).
// Shipping falls to Foxy DEFAULT. Product code must stay in sync with HMAC #4.
const CART_PRODUCT_CODE = 'tf-custom';
const CART_PRODUCT_NAME_BASE = 'Custom Blend';

/* Phone / builder UX copy (Phase 2). Verbatim — do not reword. */
const TF_STRINGS = {
  UNDO_LABEL: 'Undo',
  UNDO_DONE_TOAST: 'Back in your blend',
  CLEAR_BLEND_LABEL: 'Clear blend',
  CLEAR_DONE_TOAST: 'Blend cleared',
  REPLACE_CONFIRM_TITLE: 'Replace your blend?',
  REPLACE_CONFIRM_BODY: "Loading {preset} swaps out the {count} ingredients you've picked.",
  REPLACE_CONFIRM_BODY_ONE: "Loading {preset} swaps out the 1 ingredient you've picked.",
  REPLACE_CONFIRM_YES: 'Replace it',
  REPLACE_CONFIRM_NO: 'Keep mine',
  DOSE_DECREASE_ARIA: 'Decrease {name} dose',
  DOSE_INCREASE_ARIA: 'Increase {name} dose',
};

const pricing = {
  base: 15,
  rarity: { low: 2.5, mid: 2.0, high: 1.75, premium: 1.5 },
  volume: { max: 0.38, base: 0.15, steepness: 0.08 }
};

// ---------- Foxy customer portal + SSO ----------
function updateSaveButton(loggedIn){
  const b=$id('savePreset'); if(!b) return;
  b.dataset.loggedIn = loggedIn ? '1' : '0';
  b.textContent = loggedIn ? '★ Save as preset' : '🔒 Log in to save as preset';
}

function findFoxyPortal() {
  const portalWrapper = document.getElementById('foxy-customer-portal') ||
    document.querySelector('#login-modal #foxy-customer-portal');
  return portalWrapper?.querySelector('foxy-customer-portal') ||
    document.querySelector('#login-modal foxy-customer-portal') ||
    document.querySelector('foxy-customer-portal');
}

function configureFoxyPortal(portal = findFoxyPortal()) {
  if (!portal) return null;
  let configured = false;
  if (portal.getAttribute('settings') !== FOXY_PORTAL_SETTINGS_URL) {
    portal.setAttribute('settings', FOXY_PORTAL_SETTINGS_URL);
    configured = true;
  }
  if (portal.settings !== FOXY_PORTAL_SETTINGS_URL) {
    portal.settings = FOXY_PORTAL_SETTINGS_URL;
    configured = true;
  }
  if (portal.getAttribute('sso') !== 'true') {
    portal.setAttribute('sso', 'true');
    configured = true;
  }
  if (portal.getAttribute('sso-callback-url') !== FOXY_SSO_FUNCTION_URL) {
    portal.setAttribute('sso-callback-url', FOXY_SSO_FUNCTION_URL);
    configured = true;
  }
  if (portal.getAttribute('base') !== FOXY_PORTAL_BASE_URL) {
    portal.setAttribute('base', FOXY_PORTAL_BASE_URL);
    configured = true;
  }
  if (configured) console.log('🔐 Foxy portal configured');
  if (!portal.dataset.foxyConfigured) portal.dataset.foxyConfigured = 'true';
  return portal;
}

function ensureFoxyPortalConfigured() {
  configureFoxyPortal();
}

function bootstrapFoxyPortal() {
  ensureFoxyPortalConfigured();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', ensureFoxyPortalConfigured);
  }
  if (window?.customElements && typeof window.customElements.whenDefined === 'function') {
    window.customElements.whenDefined('foxy-customer-portal').then(() => configureFoxyPortal()).catch(() => {});
  }
  let tries = 0;
  const maxTries = 10;
  const timer = setInterval(() => {
    tries += 1;
    ensureFoxyPortalConfigured();
    if (findFoxyPortal() || tries >= maxTries) clearInterval(timer);
  }, 300);
  const observer = new MutationObserver(() => {
    if (configureFoxyPortal()) observer.disconnect();
  });
  if (document.body) observer.observe(document.body, { childList: true, subtree: true });
}

async function handleFoxySsoLogin(event) {
  try {
    const token = event?.detail?.jwt || event?.detail?.token;
    if (!token) {
      console.error('SSO event missing JWT payload');
      return;
    }
    const response = await fetch(FOXY_SSO_FUNCTION_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data?.error || `SSO verification failed (${response.status})`);
    if (data && data.customer_id) {
      document.cookie = `foxy_customer_id=${encodeURIComponent(data.customer_id)}; Path=/; Secure; SameSite=Lax; Max-Age=86400`;
      localStorage.setItem('foxy_customer_id', data.customer_id);
      localStorage.setItem('foxy_login_check_time', Date.now().toString());
      if (data.customer_email) localStorage.setItem('foxy_customer_email', data.customer_email);
      if (data.access_token) {
        localStorage.setItem('foxy_portal_access_token', data.access_token);
        const expires = parseInt(data.expires_in, 10);
        if (!Number.isNaN(expires)) {
          localStorage.setItem('foxy_portal_access_token_expiration', (Date.now() + expires * 1000).toString());
        }
      }
      if (data.customer_href) localStorage.setItem('foxy_customer_href', data.customer_href);
      // Signed session token our own functions verify (foxy-presets / foxy-last-order).
      if (data.session_token) {
        localStorage.setItem('tf_session_token', data.session_token);
        const sExp = parseInt(data.session_expires_in, 10);
        localStorage.setItem('tf_session_token_expiration',
          (Date.now() + (Number.isNaN(sExp) ? 86400 : sExp) * 1000).toString());
      }
    }
    if (event?.detail) {
      const payload = {
        customer_id: data?.customer_id || null,
        access_token: data?.access_token || null,
        expires_in: data?.expires_in || null
      };
      if (typeof event.detail.done === 'function') event.detail.done(payload);
      else if (typeof event.detail.resolve === 'function') event.detail.resolve(payload);
    }
    console.log('✅ Foxy SSO handshake complete');
    syncPresetUIWithLogin();
  } catch (err) {
    console.error('SSO handshake error:', err);
    if (event?.detail && typeof event.detail.reject === 'function') event.detail.reject(err);
  }
}

// Returns a non-expired session token, or null. This is the ONLY credential the
// authenticated preset/last-order calls send — the server derives the customer id from it.
function getSessionToken() {
  const t = localStorage.getItem('tf_session_token');
  if (!t) return null;
  const exp = parseInt(localStorage.getItem('tf_session_token_expiration') || '0', 10);
  if (exp && Date.now() >= exp) {
    localStorage.removeItem('tf_session_token');
    localStorage.removeItem('tf_session_token_expiration');
    return null;
  }
  return t;
}

// Ensures a valid session token exists, minting one via foxy-sso from the Foxy customer
// portal's session JWT when needed. The `foxy-sso-login` event does not fire reliably in
// this portal, so we read the JWT straight from the portal's localStorage `session`.
async function ensureSessionToken() {
  const existing = getSessionToken();
  if (existing) return existing;
  let jwt = null;
  try { jwt = (JSON.parse(localStorage.getItem('session') || '{}') || {}).jwt || null; } catch (e) {}
  if (!jwt) return null;
  try {
    const res = await fetch(FOXY_SSO_FUNCTION_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: jwt })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.session_token) {
      localStorage.setItem('tf_session_token', data.session_token);
      const sExp = parseInt(data.session_expires_in, 10);
      localStorage.setItem('tf_session_token_expiration',
        (Date.now() + (Number.isNaN(sExp) ? 86400 : sExp) * 1000).toString());
      if (data.customer_id) localStorage.setItem('foxy_customer_id', String(data.customer_id));
      if (data.customer_email) localStorage.setItem('foxy_customer_email', data.customer_email);
      return data.session_token;
    }
    console.warn('🔐 Session token mint failed:', data.error || res.status);
  } catch (e) {
    console.error('🔐 ensureSessionToken error:', e);
  }
  return null;
}

bootstrapFoxyPortal();
document.addEventListener('foxy-sso-login', handleFoxySsoLogin, { once: false });

// ---------- Pricing & calories ----------
function rarityTier(costPerGram) {
  return costPerGram < 0.03 ? 'low' : costPerGram < 0.05 ? 'mid' : costPerGram < 0.10 ? 'high' : 'premium';
}

function volumeDiscount(ingredientValue) {
  const max = pricing.volume.max;
  const base = pricing.volume.base;
  const steepness = pricing.volume.steepness;
  const discount = Math.min(max, base + (Math.log(ingredientValue + 1) * steepness));
  return 1 - discount;
}

function calcPrice(ingredients) {
  if (!ingredients || ingredients.length === 0) return pricing.base;
  let ingredientCost = 0;
  let totalIngredientValue = 0;
  ingredients.forEach(item => {
    const costPerGram = parseFloat(item.costPerGram) || 0;
    const tier = rarityTier(costPerGram);
    const multiplier = pricing.rarity[tier];
    const totalWeight = item.dosage * SERVINGS;
    const cost = totalWeight * costPerGram * multiplier;
    ingredientCost += cost;
    totalIngredientValue += totalWeight * costPerGram * multiplier;
  });
  return pricing.base + (ingredientCost * volumeDiscount(totalIngredientValue));
}
// ---------- Cookie / JWT / customer-id helpers ----------
function getCookie(name) {
  const cookie = document.cookie.split('; ').find(row => row.startsWith(name + '='));
  return cookie ? decodeURIComponent(cookie.split('=')[1]) : null;
}

function getQueryParam(name) {
  const params = new URLSearchParams(window.location.search);
  return params.get(name);
}

function customerIdFromHref(value) {
  if (!value) return null;
  try {
    const url = new URL(value, window.location.origin);
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length) return parts[parts.length - 1];
  } catch (_) {
    const parts = value.split(/[\\/]/).filter(Boolean);
    if (parts.length) return parts[parts.length - 1];
  }
  return null;
}

function decodeJwtPayload(token) {
  try {
    const b64 = token.split('.')[1]?.replace(/-/g, '+').replace(/_/g, '/');
    if (!b64) return null;
    const json = decodeURIComponent(atob(b64).split('').map(ch => '%' + ('00' + ch.charCodeAt(0).toString(16)).slice(-2)).join(''));
    return JSON.parse(json);
  } catch (_) {
    return null;
  }
}

function persistCustomerIdFromSession() {
  try {
    const sessionKeys = ['session', 'foxy_session', 'foxy_session_session'];
    for (const key of sessionKeys) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const data = JSON.parse(raw);
      const jwt = data?.jwt || data?.token;
      if (!jwt) continue;
      const payload = decodeJwtPayload(jwt);
      if (!payload?.customer_id) continue;
      const customerId = String(payload.customer_id);
      localStorage.setItem('foxy_customer_id', customerId);
      localStorage.setItem('foxy_login_check_time', Date.now().toString());
      if (payload.customer_email) localStorage.setItem('foxy_customer_email', payload.customer_email);
      document.cookie = `foxy_customer_id=${encodeURIComponent(customerId)}; Path=/; Secure; SameSite=Lax; Max-Age=86400`;
      console.log('🔐 Customer ID from session:', customerId);
      return customerId;
    }
  } catch (_) {}
  return null;
}

function fetchCustomerFromFoxyApi() {
  return fetch('https://tailorfit.foxycart.com/s/customer', {
    method: 'GET',
    credentials: 'include',
    headers: { 'Accept': 'application/json', 'FOXY-API-VERSION': '1' }
  }).then(res => {
    if (!res.ok) return null;
    return res.json();
  }).then(data => {
    if (!data?.id) return null;
    const customerId = String(data.id);
    localStorage.setItem('foxy_customer_id', customerId);
    localStorage.setItem('foxy_login_check_time', Date.now().toString());
    if (data.email) localStorage.setItem('foxy_customer_email', data.email);
    document.cookie = `foxy_customer_id=${encodeURIComponent(customerId)}; Path=/; Secure; SameSite=Lax; Max-Age=86400`;
    console.log('🔐 Customer ID from /s/customer API:', customerId);
    return customerId;
  }).catch(() => null);
}

// Reads the portal's shadow DOM to decide if the customer is logged in. Caches 5 min.
function checkFoxyLoginStatus() {
  return new Promise(resolve => {
    console.log("🔐 FOXY LOGIN CHECK START");
    const storedCustomerId = localStorage.getItem('foxy_customer_id');
    const lastCheckTime = localStorage.getItem('foxy_login_check_time');
    const now = Date.now();
    console.log("🔐 Stored customer ID:", storedCustomerId);
    console.log("🔐 Last check time:", lastCheckTime);
    console.log("🔐 Current time:", now);
    if (storedCustomerId && lastCheckTime && (now - parseInt(lastCheckTime)) < 300000) {
      console.log("🔐 Using cached result - logged in:", true);
      resolve(true);
      return;
    }
    console.log("🔐 Cache expired or missing, running full check");

    const evaluateShadow = (root, removeOnLogout) => {
      const loggedOutView = root.querySelector('foxy-internal-customer-portal-logged-out-view');
      const loggedInView = root.querySelector('foxy-internal-customer-portal-logged-in-view');
      console.log("🔐 Logged out view found:", !!loggedOutView);
      console.log("🔐 Logged in view found:", !!loggedInView);
      const isLoggedIn = !!loggedInView && !loggedOutView;
      console.log("🔐 LOGIN CHECK RESULT:", isLoggedIn ? "LOGGED IN" : "NOT LOGGED IN");
      if (isLoggedIn) {
        localStorage.setItem('foxy_login_check_time', now.toString());
        resolve(true);
      } else {
        localStorage.removeItem('foxy_customer_id');
        localStorage.removeItem('foxy_login_check_time');
        localStorage.removeItem('foxy_customer_email');
        resolve(false);
      }
    };

    const portalWrapper = document.getElementById('foxy-customer-portal') ||
      document.querySelector('#login-modal #foxy-customer-portal');
    const portalElement = portalWrapper?.querySelector('foxy-customer-portal') ||
      document.querySelector('#login-modal foxy-customer-portal') ||
      document.querySelector('foxy-customer-portal');

    if (portalElement) {
      console.log("🔐 Found portal element on page");
      try {
        const shadow = portalElement.shadowRoot;
        console.log("🔐 Shadow root found:", !!shadow);
        if (shadow) {
          evaluateShadow(shadow);
        } else {
          console.log("🔐 No shadow root found, trying direct query");
          evaluateShadow(portalElement);
        }
      } catch (err) {
        console.log("🔐 Error in login check:", err);
        resolve(false);
      }
      return;
    }

    console.log("🔐 No existing portal element found, trying fallback");
    if (customElements.get('foxy-customer-portal')) {
      console.log("🔐 Foxy Customer Portal element found");
      const tempPortal = document.createElement('foxy-customer-portal');
      tempPortal.setAttribute('base', 'https://tailorfit.foxycart.com/s/customer/');
      tempPortal.style.cssText = 'position:absolute;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0;pointer-events:none;visibility:hidden;';
      document.body.appendChild(tempPortal);
      console.log("🔐 Portal element created and added to DOM");
      setTimeout(() => {
        try {
          const shadow = tempPortal.shadowRoot;
          console.log("🔐 Shadow root found:", !!shadow);
          if (shadow) evaluateShadow(shadow);
          else {
            console.log("🔐 No shadow root found, trying direct query");
            evaluateShadow(tempPortal);
          }
        } catch (err) {
          console.log("🔐 Error in login check:", err);
          resolve(false);
        } finally {
          document.body.removeChild(tempPortal);
        }
      }, 5000);
      return;
    }
    console.log("🔐 No Foxy customer portal element found");
    resolve(false);
  });
}

// ---------- Preset entry visibility ----------
let presetVisibilityTimeout = null;

function getCustomerId() {
  const params = new URLSearchParams(window.location.search);
  const fromUrl = params.get('fc_customer_id') || params.get('customer_id');
  if (fromUrl) {
    localStorage.setItem('foxy_customer_id', fromUrl);
    localStorage.setItem('foxy_login_check_time', Date.now().toString());
    return fromUrl;
  }
  const cookieCustomerId = getCookie('foxy_customer_id');
  if (cookieCustomerId) {
    localStorage.setItem('foxy_customer_id', cookieCustomerId);
    localStorage.setItem('foxy_login_check_time', Date.now().toString());
    return cookieCustomerId;
  }
  return localStorage.getItem('foxy_customer_id');
}

function checkPortalForCustomerData(portal) {
  if (!portal) return null;
  if (portal.href) {
    const match = portal.href.match(/\/customer\/(\d+)/);
    if (match) {
      localStorage.setItem('foxy_customer_id', match[1]);
      document.cookie = `foxy_customer_id=${encodeURIComponent(match[1])}; Path=/; Secure; SameSite=Lax; Max-Age=86400`;
      localStorage.setItem('foxy_login_check_time', Date.now().toString());
      console.log("🔐 Customer ID from portal href:", match[1]);
      return match[1];
    }
  }
  if (portal.customerId) {
    const customerId = String(portal.customerId);
    localStorage.setItem('foxy_customer_id', customerId);
    document.cookie = `foxy_customer_id=${encodeURIComponent(customerId)}; Path=/; Secure; SameSite=Lax; Max-Age=86400`;
    localStorage.setItem('foxy_login_check_time', Date.now().toString());
    console.log("🔐 Customer ID from portal.customerId:", customerId);
    return customerId;
  }
  if (portal.customer) {
    const customer = portal.customer;
    const linkHref = customer?._links?.['https://api.foxycart.com/rels/customer']?.href ||
      customer?._links?.self?.href || customer?.href || null;
    const customerId = customer?.id ? String(customer.id) : (linkHref ? customerIdFromHref(linkHref) : null);
    if (customerId) {
      localStorage.setItem('foxy_customer_id', customerId);
      localStorage.setItem('foxy_login_check_time', Date.now().toString());
      if (linkHref) localStorage.setItem('foxy_customer_href', linkHref);
      document.cookie = `foxy_customer_id=${encodeURIComponent(customerId)}; Path=/; Secure; SameSite=Lax; Max-Age=86400`;
      if (customer.email) localStorage.setItem('foxy_customer_email', customer.email);
      console.log("🔐 Customer ID from portal.customer:", customerId);
      return customerId;
    }
  }
  return null;
}

function pollPortalForCustomerData(portal, maxTries = 10, interval = 300) {
  return new Promise(resolve => {
    let tries = 0;
    const run = () => {
      const customerId = checkPortalForCustomerData(portal);
      if (customerId) { resolve(customerId); return; }
      if (++tries >= maxTries) { resolve(null); return; }
      setTimeout(run, interval);
    };
    run();
  });
}

function getCustomerEmailFromPortal() {
  return new Promise(async resolve => {
    console.log("🔐 Getting customer email from portal...");
    const portalWrapper = document.getElementById('foxy-customer-portal') ||
      document.querySelector('#login-modal #foxy-customer-portal');
    let portalElement = null;
    if (portalWrapper && portalWrapper.querySelector) {
      portalElement = portalWrapper.querySelector('foxy-customer-portal');
    }
    if (!portalElement) {
      portalElement = document.querySelector('#login-modal foxy-customer-portal') ||
        document.querySelector('foxy-customer-portal');
    }
    const finish = email => {
      if (email) { localStorage.setItem('foxy_customer_email', email); resolve(email); }
      else resolve(null);
    };
    if (!portalElement) {
      console.log("🔐 No portal element found");
      finish(null);
      return;
    }
    console.log("🔐 Portal element found, polling for customer data...");
    const customerId = await pollPortalForCustomerData(portalElement);
    if (customerId) { finish(null); return; }

    if (portalElement.href) {
      const hrefMatch = portalElement.href.match(/\/customer\/(\d+)/);
      if (hrefMatch) {
        console.log("🔐 Customer ID from portal href:", hrefMatch[1]);
        localStorage.setItem('foxy_customer_id', hrefMatch[1]);
        document.cookie = `foxy_customer_id=${encodeURIComponent(hrefMatch[1])}; Path=/; Secure; SameSite=Lax; Max-Age=86400`;
        finish(null);
        return;
      }
    }
    if (portalElement.customerId) {
      console.log("🔐 Customer ID from portal property:", portalElement.customerId);
      localStorage.setItem('foxy_customer_id', portalElement.customerId.toString());
      document.cookie = `foxy_customer_id=${encodeURIComponent(portalElement.customerId.toString())}; Path=/; Secure; SameSite=Lax; Max-Age=86400`;
      finish(null);
      return;
    }
    if (portalElement.customer) {
      console.log("🔐 Customer object from portal:", portalElement.customer);
      const customer = portalElement.customer;
      const linkHref = customer?._links?.['https://api.foxycart.com/rels/customer']?.href ||
        customer?._links?.self?.href || customer?.href || null;
      let customerId = null;
      if (customer.id) customerId = customer.id.toString();
      else if (linkHref) customerId = customerIdFromHref(linkHref);
      if (customerId) {
        localStorage.setItem('foxy_customer_id', customerId);
        localStorage.setItem('foxy_login_check_time', Date.now().toString());
        if (linkHref) localStorage.setItem('foxy_customer_href', linkHref);
        document.cookie = `foxy_customer_id=${encodeURIComponent(customerId)}; Path=/; Secure; SameSite=Lax; Max-Age=86400`;
        if (customer.email) { localStorage.setItem('foxy_customer_email', customer.email); finish(customer.email); return; }
        finish(null);
        return;
      }
      if (customer.email) { finish(customer.email); return; }
    }
    const shadow = portalElement.shadowRoot;
    if (!shadow) { console.log("🔐 No shadow root found"); finish(null); return; }
    const loggedInView = shadow.querySelector('foxy-internal-customer-portal-logged-in-view');
    if (!loggedInView) { console.log("🔐 No logged in view found"); finish(null); return; }
    const emailRegex = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/i;
    const allText = loggedInView.textContent || loggedInView.innerText;
    console.log("🔐 Logged in view text length:", allText ? allText.length : 0);
    if (allText && allText.length > 5) {
      const emailMatch = allText.match(emailRegex);
      if (emailMatch) { console.log("🔐 Email found in text:", emailMatch[0]); finish(emailMatch[0]); return; }
    }
    const emailInputs = loggedInView.querySelectorAll('input[type=email],input[name*=email i],input[id*=email i]');
    console.log("🔐 Email inputs found:", emailInputs.length);
    for (let i = 0; i < emailInputs.length; i++) {
      const input = emailInputs[i];
      if (input.value && input.value.includes('@')) { console.log("🔐 Email from input:", input.value); finish(input.value); return; }
    }
    const allElements = loggedInView.querySelectorAll('*');
    console.log("🔐 All elements in logged in view:", allElements.length);
    const maxCheck = Math.min(allElements.length, 50);
    for (let i = 0; i < maxCheck; i++) {
      const text = allElements[i].textContent || allElements[i].innerText || '';
      if (text && text.length > 5 && text.includes('@')) {
        const emailMatch = text.match(emailRegex);
        if (emailMatch) { console.log("🔐 Email found in element:", emailMatch[0]); finish(emailMatch[0]); return; }
      }
    }
    console.log("🔐 No email found in portal");
    finish(null);
  });
}

function getCustomerIdFromPortal() {
  return new Promise(resolve => {
    persistCustomerIdFromSession();
    const storedCustomerId = localStorage.getItem('foxy_customer_id');
    if (storedCustomerId && storedCustomerId !== 'portal_element_authenticated') {
      console.log("🔐 Using stored customer ID:", storedCustomerId);
      resolve(storedCustomerId);
      return;
    }
    const storedHref = localStorage.getItem('foxy_customer_href');
    if (storedHref) {
      const derivedId = customerIdFromHref(storedHref);
      if (derivedId) {
        console.log("🔐 Customer ID from stored href:", derivedId);
        localStorage.setItem('foxy_customer_id', derivedId);
        localStorage.setItem('foxy_login_check_time', Date.now().toString());
        document.cookie = `foxy_customer_id=${encodeURIComponent(derivedId)}; Path=/; Secure; SameSite=Lax; Max-Age=86400`;
        resolve(derivedId);
        return;
      }
    }
    const cookieCustomerId = getCookie('foxy_customer_id');
    if (cookieCustomerId) {
      console.log("🔐 Customer ID from cookie:", cookieCustomerId);
      localStorage.setItem('foxy_customer_id', cookieCustomerId);
      localStorage.setItem('foxy_login_check_time', Date.now().toString());
      resolve(cookieCustomerId);
      return;
    }
    const fetchByEmail = email => {
      if (!email) { resolve(null); return; }
      const endpoint = NETLIFY_FUNCTION_URL + '?email=' + encodeURIComponent(email);
      fetch(endpoint).then(res => res.json()).then(data => {
        if (data.success && data.customerId) {
          console.log("🔐 Customer ID from email lookup:", data.customerId);
          localStorage.setItem('foxy_customer_id', data.customerId);
          localStorage.setItem('foxy_login_check_time', Date.now().toString());
          document.cookie = `foxy_customer_id=${encodeURIComponent(data.customerId)}; Path=/; Secure; SameSite=Lax; Max-Age=86400`;
          resolve(data.customerId);
        } else {
          console.warn("🔐 Email lookup did not return a customer ID");
          resolve(null);
        }
      }).catch(err => {
        console.error("🔐 Error during email lookup:", err);
        resolve(null);
      });
    };
    fetchCustomerFromFoxyApi().then(apiCustomerId => {
      if (apiCustomerId) { resolve(apiCustomerId); return; }
      const storedEmail = localStorage.getItem('foxy_customer_email');
      if (storedEmail) {
        console.log("🔐 Using stored customer email for lookup:", storedEmail);
        fetchByEmail(storedEmail);
        return;
      }
      getCustomerEmailFromPortal().then(email => {
        if (email) { console.log("🔐 Email discovered from portal:", email); fetchByEmail(email); return; }
        console.warn("🔐 No customer ID or email found");
        resolve(null);
      });
    });
  });
}

// ---------- Preset save / load (Foxy customer attributes via Netlify) ----------
function savePresetToFoxyAPI(presetSlot, presetData) {
  return new Promise(resolve => {
    getCustomerIdFromPortal().then(customerId => {
      if (!customerId) {
        const email = prompt("To save presets to your account, enter the email you use for Tailor Fit:");
        if (!email || !email.trim()) {
          console.error("🔐 No customer ID found");
          resolve(false);
          return;
        }
        fetch(NETLIFY_FUNCTION_URL + '?email=' + encodeURIComponent(email.trim())).then(res => res.json()).then(data => {
          if (data.success && data.customerId) {
            localStorage.setItem('foxy_customer_id', data.customerId);
            localStorage.setItem('foxy_login_check_time', Date.now().toString());
            localStorage.setItem('foxy_customer_email', email.trim());
            document.cookie = 'foxy_customer_id=' + encodeURIComponent(data.customerId) + '; Path=/; Secure; SameSite=Lax; Max-Age=86400';
            savePresetToFoxyAPI(presetSlot, presetData).then(resolve);
          } else {
            resolve(false);
          }
        }).catch(() => resolve(false));
        return;
      }
      ensureSessionToken().then(sessionToken => {
        if (!sessionToken) { console.warn('🔐 No session token; cannot save preset to Foxy'); resolve(false); return; }
        fetch(NETLIFY_FUNCTION_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + sessionToken },
          body: JSON.stringify({ slot: presetSlot, preset: presetData })
        }).then(res => res.json()).then(data => {
          if (data.success) { console.log("🔐 Preset saved to FoxyCart"); resolve(true); }
          else { console.error("🔐 Failed to save preset:", data.error); resolve(false); }
        }).catch(err => {
          console.error("🔐 Error saving preset:", err);
          resolve(false);
        });
      });
    });
  });
}

function loadPresetsFromFoxyAPI() {
  return new Promise(resolve => {
    getCustomerIdFromPortal().then(customerId => {
      if (!customerId) {
        console.log("🔐 No customer ID found, returning empty presets");
        resolve({ p1: null, p2: null, p3: null });
        return;
      }
      ensureSessionToken().then(sessionToken => {
        if (!sessionToken) { resolve({ p1: null, p2: null, p3: null }); return; }
        fetch(NETLIFY_FUNCTION_URL, { headers: { 'Authorization': 'Bearer ' + sessionToken } }).then(res => res.json()).then(data => {
          if (data.success && data.presets) {
            console.log("🔐 Presets loaded from FoxyCart:", data.presets);
            resolve({ p1: data.presets['1'] || null, p2: data.presets['2'] || null, p3: data.presets['3'] || null });
          } else {
            resolve({ p1: null, p2: null, p3: null });
          }
        }).catch(err => {
          console.error("🔐 Error loading presets:", err);
          resolve({ p1: null, p2: null, p3: null });
        });
      });
    }).catch(err => {
      console.error("🔐 Error obtaining customer ID:", err);
      resolve({ p1: null, p2: null, p3: null });
    });
  });
}

// Loads presets from Foxy, falling back to localStorage.
function loadPresets() {
  return new Promise(resolve => {
    loadPresetsFromFoxyAPI().then(apiPresets => {
      if (Object.values(apiPresets).some(v => v !== null)) { resolve(apiPresets); return; }
      const customerId = getCustomerId();
      const presets = { p1: null, p2: null, p3: null };
      if (customerId) {
        ['1', '2', '3'].forEach(slot => {
          const data = localStorage.getItem(`presets_${customerId}_${slot}`);
          if (data) presets[`p${slot}`] = JSON.parse(data);
        });
      } else {
        ['1', '2', '3'].forEach(slot => {
          const data = localStorage.getItem(`supplement_preset_${slot}`);
          if (data) presets[`p${slot}`] = JSON.parse(data);
        });
      }
      resolve(presets);
    });
  });
}

function populatePresetInputs(presets) {
  ['1','2','3'].forEach(slot => {
    const input = document.getElementById('preset-' + slot);
    if (input) {
      input.value = '';
      input.placeholder = presets['p'+slot] ? presets['p'+slot].name : `Preset ${slot}`;
    }
  });
}

// Saves to Foxy, falling back to localStorage.
function savePreset(slot, presetData) {
  return new Promise(resolve => {
    savePresetToFoxyAPI(slot, presetData).then(apiSuccess => {
      if (apiSuccess) { resolve(true); return; }
      try {
        const customerId = getCustomerId();
        const key = customerId ? `presets_${customerId}_${slot}` : `supplement_preset_${slot}`;
        localStorage.setItem(key, JSON.stringify(presetData));
        resolve(true);
      } catch (err) {
        resolve(false);
      }
    }).catch(err => {
      console.error("🔐 Error saving preset:", err);
      resolve(false);
    });
  });
}

// Convert a cart-option dose label ("5.00g" / "500mg") back to grams.
function parseDoseToGrams(label) {
  if (!label) return 0;
  const s = String(label).trim().toLowerCase();
  const num = parseFloat(s.replace(/[^0-9.]/g, "")) || 0;
  return s.endsWith("mg") ? num / 1000 : num; // "g" or bare = grams
}

function loadLastOrder(returnFocusEl) {
  getCustomerIdFromPortal().then(customerId => {
    if (!customerId) { alert("Please log in to load your last order."); return; }
    ensureSessionToken().then(sessionToken => {
      if (!sessionToken) { alert("Please log in to load your last order."); return; }
      fetch(FOXY_LAST_ORDER_FUNCTION_URL, { headers: { 'Authorization': 'Bearer ' + sessionToken } })
        .then(res => res.json())
        .then(data => {
          if (!data.success) { console.error("Last order error:", data.error); alert("Sorry, we couldn't load your last order."); return; }
          if (!data.found)   { alert("We couldn't find a previous order on your account."); return; }
          const customItem = (data.order.items || []).find(it => isCustomCartItem(it));
          if (!customItem) {
            alert("Your last order was one of our ready-made blends — you can re-order it from the Shop.");
            return;
          }
          if (!loadLastOrderFromItem(customItem, returnFocusEl)) {
            alert("We couldn't read the ingredients from your last order.");
          }
        })
        .catch(err => { console.error("Last order fetch failed:", err); alert("Sorry, we couldn't load your last order."); });
    });
  });
}

// Capture customer id passed back in the URL (e.g. after Foxy redirect)
(function captureCustomerIdFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const customerId = params.get('fc_customer_id') || params.get('customer_id');
  if (customerId) {
    localStorage.setItem('foxy_customer_id', customerId);
    localStorage.setItem('foxy_login_check_time', Date.now().toString());
    document.cookie = `foxy_customer_id=${encodeURIComponent(customerId)}; Path=/; Secure; SameSite=Lax; Max-Age=86400`;
    console.log("🔐 Customer ID from URL:", customerId);
  }
})();
/* =====================================================================
 * Tailor Fit — Custom Supplement Builder · UI layer (redesign)
 * Renders presets/catalog/flavors/summary from the hidden Webflow CMS
 * lists into the #tf-builder embed, reusing the backend half verbatim.
 * ===================================================================== */

/* ---------- state ---------- */
let selected = [];               // [{name, dosage(g/serving)}]
let flavor = null;               // flavor name
let INGREDIENTS = [], FLAVORS = [], PRESETS = [], byName = {};
let activeFilter = 'all', search = '';
let undoSnapshot = null;         // one-level undo: {selected, flavor}
let replaceConfirmReturnFocus = null;
const presetCache = new Map();   // slug -> [ingredient names]
const CAT_ORDER = ["Energy & Focus","Specialty Ingredients","Amino Acids","Creatine","Hydration & Electrolytes","Recovery & Sleep","Vitamins & Minerals","Carbs & Extras"];

/* ---------- California creatine card note (v2.1.0) ----------
 * Shows CA_NOTE_TEXT on the Creatine Monohydrate card from 2027-01-01T08:00:00Z (midnight Pacific, Jan 1 2027).
 * Preview before that date: open /custom-supplement?tf_ca_guard_test=1 (flag lasts 24 h in THAT browser only, localStorage with
 * cookie fallback, same key/expiry rules as the Foxy checkout guard); ?tf_ca_guard_test=0 clears it. While the flag is on and the
 * date has not been reached, a separate "TEST MODE" tag sits above the note (outside the note text).
 * Any error means the flag is off: before the date nothing shows, after the date the note shows. */
const CA_NOTE_TEXT = "Orders that contain creatine can't ship to California addresses.";
const CA_NOTE_FROM_MS = Date.parse('2027-01-01T08:00:00Z');
const CA_NOTE_CARDS = ['creatine monohydrate'];          // lower-case ingredient names that get the note
const CA_TEST_KEY = 'tf_ca_guard_test', CA_TEST_TTL_MS = 24*60*60*1000;
function caCookieGet(){ try{ const m=new RegExp('(?:^|;\\s*)'+CA_TEST_KEY+'=([^;]*)').exec(String(document.cookie||'')); return m?m[1]:null; }catch(e){ return null; } }
function caCookieSet(exp){ try{ const sec=String(window.location.protocol)==='https:'?'; Secure':''; document.cookie=CA_TEST_KEY+'='+exp+'; expires='+new Date(exp).toUTCString()+'; path=/; SameSite=Lax'+sec; }catch(e){} }
function caFlagClear(){ try{ window.localStorage.removeItem(CA_TEST_KEY); }catch(e){} try{ document.cookie=CA_TEST_KEY+'=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; SameSite=Lax'; }catch(e){} }
function caValidExpiry(v){ if(v==null||!/^\d{10,15}$/.test(String(v))) return false; const exp=Number(v), now=Date.now(); return exp>now && exp-now<=CA_TEST_TTL_MS+60000; }
function caTestModeOn(){
  try{
    const vals=[]; let stale=false, v;
    try{ v=window.localStorage.getItem(CA_TEST_KEY); if(v!=null) vals.push(v); }catch(e){}
    v=caCookieGet(); if(v!=null) vals.push(v);
    let on=false; vals.forEach(x=>{ if(caValidExpiry(x)) on=true; else stale=true; });
    if(!on && stale) caFlagClear();
    return on;
  }catch(e){ return false; }
}
function caHandleTestParam(){
  try{
    const m=/[?&]tf_ca_guard_test=([^&#]*)/.exec(String(window.location.search||'')); if(!m) return;
    if(m[1]==='0'){ caFlagClear(); return; }
    if(m[1]!=='1') return;
    const exp=Date.now()+CA_TEST_TTL_MS, want=String(exp); let wrote=false;
    try{ window.localStorage.setItem(CA_TEST_KEY,want); wrote=window.localStorage.getItem(CA_TEST_KEY)===want; }catch(e){}
    if(!wrote){ caCookieSet(exp); wrote=caCookieGet()===want; }
  }catch(e){}
}
function caNoteHTML(ing){
  try{
    if(!CA_NOTE_CARDS.includes(String(ing.name||'').trim().toLowerCase())) return '';
    const past = Date.now() >= CA_NOTE_FROM_MS;
    const test = !past && caTestModeOn();
    if(!past && !test) return '';
    return (test?'<div class="ca-note-test" style="font-size:11px;font-weight:700;letter-spacing:.06em;color:#b45309;margin-top:8px">TEST MODE</div>':'')
      + `<div class="ca-note" role="note" style="font-size:13px;line-height:1.4;color:var(--muted);margin-top:${test?'2px':'8px'}">${esc(CA_NOTE_TEXT)}</div>`;
  }catch(e){ return ''; }
}

/* ---------- helpers ---------- */
const esc = s => String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const cssEsc = s => (window.CSS && CSS.escape) ? CSS.escape(s) : String(s).replace(/["\\]/g,'\\$&');
const $id = id => document.getElementById(id);
/** The builder's ingredient search box (scoped to #tf-builder; see init). */
const searchInput = () => document.querySelector('#tf-builder #search');
function fmtDose(g){ g = parseFloat(g)||0; return g<1 ? `${Math.round(g*1000)}mg` : `${g.toFixed(2)}g`; }

/* ---------- CMS readers (no hardcoding) ---------- */
function readIngredients(){
  return Array.from(document.querySelectorAll('.ingredient-list .ingredient-item')).map(el=>{
    const d=el.dataset, num=v=>parseFloat(v)||0;
    return {
      name:(d.name||'').trim(), blurb:d.description||'', cat:(d.category||'').trim()||'Other',
      type:(d.supplementType||'').toLowerCase(), min:num(d.min), max:num(d.max),
      steps:parseInt(d.steps)||10, suggested:(d.suggestedDosage!=null&&d.suggestedDosage!=='')?num(d.suggestedDosage):null,
      price:num(d.price), cost:num(d.costPerGram), cal:num(d.calories),
      sweet:num(d.sweetPillar), sour:num(d.sourPillar), salty:num(d.saltyPillar),
      bitter:num(d.bitterPillar), earthy:num(d.earthyPillar), potency:num(d.potencyMultiplier)||1
    };
  }).filter(i=>i.name);
}
function readFlavors(){
  return Array.from(document.querySelectorAll('#flavor-data-list .w-dyn-item')).map(it=>{
    const txt=s=>(it.querySelector(s)?.textContent||'').trim();
    const num=s=>parseFloat(txt(s).replace(/[^0-9.\-]/g,''))||0;
    const cEl=it.querySelector('.flavor-color');
    let color=cEl?cEl.textContent.trim():'';
    if(cEl && !/^#|^rgb/.test(color)) color=getComputedStyle(cEl).backgroundColor||color;
    return { name:txt('.flavor-name'), price:num('.flavor-price'), weight:num('.flavor-weight'),
      cal:num('.flavor-calories'), sweet:num('.flavor-sweet-pillar'), sour:num('.flavor-sour-pillar'),
      salty:num('.flavor-salty-pillar'), bitter:num('.flavor-bitter-pillar'), earthy:num('.flavor-earthy-pillar'),
      color:color||'#7e8585' };
  }).filter(f=>f.name);
}
function readPresets(){
  return Array.from(document.querySelectorAll('.preset-item')).map(el=>{
    const d=el.dataset;
    const amounts=(d.ingredientAmounts||'').split(',').map(a=>parseFloat(a.trim())).filter(n=>!isNaN(n));
    return { name:(d.name||d.slug||'').trim(), slug:(d.slug||'').trim(),
      type:(d.supplementType||'').toLowerCase().trim(), desc:d.description||'', amounts, el };
  }).filter(p=>p.slug);
}

/* ---------- pricing / calories / serving (new data model) ---------- */
function pricedItems(){ return selected.map(s=>({ dosage:s.dosage, costPerGram:(byName[s.name]||{}).cost||0 })); }
function flavorPrice(){ const f=FLAVORS.find(x=>x.name===flavor); return f ? f.price*SERVINGS*0.1 : 0; }
function calcCalories(){ let t=0; selected.forEach(s=>{ const ing=byName[s.name]; if(ing) t+=s.dosage*(ing.cal||0); }); const f=FLAVORS.find(x=>x.name===flavor); if(f) t+=f.cal||0; return Math.round(t); }
function servingSize(){ let w=selected.reduce((a,s)=>a+(s.dosage||0),0); const f=FLAVORS.find(x=>x.name===flavor); if(f) w+=f.weight||0; return w; }

/**
 * Shipping weight in pounds for Foxy.
 * Fill varies by blend (no fixed tub/fill target):
 *   powder_g = (sum of selected ingredient g/serving + flavor powder g) × SERVINGS
 *   weight_lb = (powder_g + PACKAGING_GRAMS) / GRAMS_PER_LB
 */
function cartWeightLb(){
  const ingredientGrams = selected.reduce((a,s)=>a+(s.dosage||0),0);
  const f = FLAVORS.find(x=>x.name===flavor);
  const flavorGrams = f ? (f.weight||0) : 0;
  const powderGrams = (ingredientGrams + flavorGrams) * SERVINGS;
  const totalGrams = powderGrams + PACKAGING_GRAMS;
  // Foxy accepts up to three decimal places.
  return Math.round((totalGrams / GRAMS_PER_LB) * 1000) / 1000;
}

/* ---------- Mobile UI ---------- */
function injectPresetCSS(){
  if(document.getElementById('tfp-styles')) return;
  const s=document.createElement('style'); s.id='tfp-styles';
  s.textContent=`
    #tf-builder .preset-card{cursor:pointer}
    #tf-builder .preset-card .info{display:none;position:absolute;top:14px;right:14px;width:26px;height:26px;border-radius:50%;border:1.5px solid var(--line);background:var(--panel-2);color:var(--text-soft);font-style:italic;font-weight:800;font-size:13px;line-height:1;align-items:center;justify-content:center;cursor:pointer;z-index:3}
    #tf-builder .preset-card .info:hover{border-color:var(--teal);color:#fff}
    @media (max-width:767px){
      #tf-builder .preset-rail{display:flex;flex-direction:column;overflow-x:visible;gap:10px;scroll-snap-type:none}
      #tf-builder .preset-card{padding:14px 50px 14px 16px;gap:6px}
      #tf-builder .preset-card .info{display:flex}
      #tf-builder .preset-card .desc{display:none}
      #tf-builder .preset-card.desc-open .desc{display:block;margin-top:8px}
      #tf-builder .preset-card .apply{display:none}
    }
  `;
  document.head.appendChild(s);
}

/* ---------- render: Tailor Fit presets ---------- */
function renderPresets(){
  const rail=$id('presetRail'); if(!rail) return;
  injectPresetCSS();
  const tagCls=t=>t.includes('pre')&&t.includes('post')?'both':t.includes('post')?'post':'pre';
  const tagLbl=t=>t.includes('pre')&&t.includes('post')?'Pre / Post':t.includes('post')?'Post-Workout':t.includes('pre')?'Pre-Workout':'Blend';
  rail.innerHTML=PRESETS.map((p,i)=>`
    <div class="preset-card" data-i="${i}" role="button" tabindex="0">
      <span class="accent"></span>
      <button class="info" type="button" aria-label="About this blend">i</button>
      <span class="tag ${tagCls(p.type)}">${tagLbl(p.type)}</span>
      <h3>${esc(p.name)}</h3>
      <div class="desc">${esc(p.desc)}</div>
      <div class="meta">${p.amounts.length} ingredients</div>
      <button class="apply">Load this blend</button>
    </div>`).join('');
  rail.querySelectorAll('.preset-card').forEach(c=>{
    const load=()=>applyPreset(PRESETS[+c.dataset.i], c);
    c.addEventListener('click', load);
    c.addEventListener('keydown', e=>{ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); load(); } });
    c.querySelector('.info')?.addEventListener('click', e=>{ e.stopPropagation(); e.preventDefault(); c.classList.toggle('desc-open'); });
  });
}

/* ---------- render: saved blends (login-gated) ---------- */
function renderUserPresets(loggedIn){
  const el=$id('userPresets'); if(!el) return;
  if(!loggedIn){
    el.innerHTML=`<button class="up-btn ghost" id="tfDoLogin">🔒 Log in</button>
      <span class="login-note">to save up to 3 blends &amp; reload past orders.</span>`;
    el.querySelector('#tfDoLogin')?.addEventListener('click', openLogin);
    return;
  }
  el.innerHTML=`<span class="login-note">Loading your blends…</span>`;
  loadPresets().then(presets=>{
    let html='';
    ['1','2','3'].forEach(slot=>{ const p=presets['p'+slot]; if(p) html+=`<button class="up-btn" data-slot="${slot}"><span class="star">★</span> ${esc(p.name)}</button>`; });
    html+=`<button class="up-btn ghost" id="loadLastOrderBtn">↺ Load last order</button>`;
    if(!Object.values(presets).some(Boolean)) html=`<span class="login-note">No saved blends yet — build one and tap <b>Save as preset</b>.</span>`+html;
    el.innerHTML=html;
    ['1','2','3'].forEach(slot=>{ const p=presets['p'+slot]; const b=el.querySelector(`.up-btn[data-slot="${slot}"]`); if(p&&b) b.addEventListener('click',e=>loadUserPreset(slot,p,e.currentTarget)); });
    el.querySelector('#loadLastOrderBtn')?.addEventListener('click',e=>loadLastOrder(e.currentTarget));
  });
}
function showLoginPrompt(){ renderUserPresets(false); }
function populateUserPresets(){ renderUserPresets(true); }
function syncPresetUIWithLogin(){ checkFoxyLoginStatus().then(li=>{ renderUserPresets(li); updateSaveButton(li); }); }

/* ---------- apply a blend (shared by presets / saved / last order) ---------- */
function snapshotBlend(){ return { selected: selected.map(s=>({name:s.name, dosage:s.dosage})), flavor }; }
function blendItemsKey(items){
  return (items||[]).map(it=>`${it.name}\0${Number(it.dosage)}`).sort().join('\n');
}
function incomingBlendDiffers(items, flavorName){
  if(blendItemsKey(selected) !== blendItemsKey(items)) return true;
  if(flavorName!=null && flavorName!=='' && flavorName!==flavor) return true;
  return false;
}
function replaceConfirmBody(presetName, count){
  const tpl = count===1 ? TF_STRINGS.REPLACE_CONFIRM_BODY_ONE : TF_STRINGS.REPLACE_CONFIRM_BODY;
  return tpl.replace('{preset}', presetName).replace('{count}', String(count));
}
function openReplaceConfirm(presetName, onYes, returnFocusEl){
  buildNativeModals();
  injectPhase2CSS();
  const ov=$id('tfm-replace');
  if(!ov) return onYes();
  replaceConfirmReturnFocus = returnFocusEl || document.activeElement;
  const body=ov.querySelector('.tfm-replace-body');
  if(body) body.textContent = replaceConfirmBody(presetName, selected.length);
  const yes=ov.querySelector('[data-tfm-replace-yes]');
  const no=ov.querySelector('[data-tfm-replace-no]');
  const finish=(apply)=>{
    const focusEl = replaceConfirmReturnFocus;
    replaceConfirmReturnFocus = null; // so closeModal does not double-restore
    closeModal(ov);
    if(apply) onYes();
    if(focusEl && typeof focusEl.focus==='function'){ try{ focusEl.focus(); }catch(e){} }
  };
  if(yes){ yes.onclick = ()=>finish(true); }
  if(no){ no.onclick = ()=>finish(false); }
  openModalEl(ov);
  (yes||no)?.focus();
}
function confirmReplaceThen(presetName, items, flavorName, onApply, returnFocusEl){
  const run=()=>{ onApply(); };
  if(!selected.length || !incomingBlendDiffers(items, flavorName)){ run(); return; }
  openReplaceConfirm(presetName, run, returnFocusEl);
}
function applyBlend(items, flavorName){
  selected = (items||[]).filter(it=>byName[it.name]).map(it=>({name:it.name, dosage:it.dosage}));
  if(flavorName){ const f=FLAVORS.find(x=>x.name===flavorName); flavor = f ? f.name : flavor; }
  renderCatalog(); renderFlavors(); renderSummary();
  $id('tf-builder')?.scrollIntoView({behavior:'smooth',block:'nearest'});
}
function applyPreset(p, returnFocusEl){
  const finish=names=>{
    const items=[]; names.forEach((nm,idx)=>{ const dose=p.amounts[idx]; if(nm&&dose>0&&byName[nm]) items.push({name:nm,dosage:dose}); });
    confirmReplaceThen(p.name||'preset', items, null, ()=>{
      applyBlend(items, null); toast(`Loaded “${p.name}” — ${items.length} ingredients`);
    }, returnFocusEl);
  };
  const cached=presetCache.get(p.slug);
  if(cached&&cached.length){ finish(cached); return; }
  if(window.jQuery){
    const tmp=document.createElement('div'); tmp.style.display='none'; document.body.appendChild(tmp);
    jQuery(tmp).load(`/presets/${p.slug} .preset-ingredient-list`, function(r,st){
      let names=[]; if(st!=='error'){ names=Array.from(tmp.querySelectorAll('.preset-ingredient')).map(i=>(i.dataset.name||'').trim()).filter(Boolean); presetCache.set(p.slug,names); }
      document.body.removeChild(tmp); finish(names);
    });
  } else { finish(Array.from(p.el.querySelectorAll('.preset-ingredient')).map(i=>(i.dataset.name||'').trim()).filter(Boolean)); }
}
function loadUserPreset(slot, presetData, returnFocusEl){
  const items=(presetData.ingredients||[]).map(i=>({name:i.name,dosage:i.dosage}));
  const flavorName=presetData.flavor||null;
  confirmReplaceThen(presetData.name||'preset', items, flavorName, ()=>{
    applyBlend(items, flavorName);
    toast(`Loaded “${presetData.name||'preset'}”`);
  }, returnFocusEl);
}
function loadLastOrderFromItem(item, returnFocusEl){
  const items=[];
  (item.options||[]).forEach(opt=>{
    if(!/^Ingredient\d+$/i.test(opt.name)) return;
    const sep=opt.value.lastIndexOf(' - '); if(sep===-1) return;
    const nm=opt.value.slice(0,sep).trim(); const dose=parseDoseToGrams(opt.value.slice(sep+3));
    if(nm&&dose>0) items.push({name:nm,dosage:dose});
  });
  if(!items.length) return false;
  const fo=(item.options||[]).find(o=>o.name==='Flavor');
  const flavorName=fo?fo.value:null;
  confirmReplaceThen('your last order', items, flavorName, ()=>{
    applyBlend(items, flavorName); toast('Loaded your last order');
  }, returnFocusEl);
  return true;
}

/* ---------- render: catalog ---------- */
function nameMatchesSearch(ing){ return !!(search && ing.name.toLowerCase().includes(search)); }
function descMatchesSearch(ing){ return !!(search && String(ing.blurb||'').toLowerCase().includes(search)); }
function ingredientMatches(ing){
  if(search && !nameMatchesSearch(ing) && !descMatchesSearch(ing)) return false;
  return activeFilter==='all' ? true : ing.type.includes(activeFilter);
}
function sortSearchMatches(list){
  if(!search) return list;
  return list.slice().sort((a,b)=>{
    const an=nameMatchesSearch(a)?0:1, bn=nameMatchesSearch(b)?0:1;
    return an-bn;
  });
}
function renderCatalog(){
  const root=$id('catalog'); if(!root) return;
  let html='', shown=0;
  if(search){
    // Flat list while searching so name matches always sort above description-only hits.
    const list=sortSearchMatches(INGREDIENTS.filter(ingredientMatches));
    shown=list.length;
    if(shown) html=`<div class="cat-group"><div class="cards">${list.map(cardHTML).join('')}</div></div>`;
  } else {
    const cats=CAT_ORDER.slice(); INGREDIENTS.forEach(i=>{ if(i.cat && !cats.includes(i.cat)) cats.push(i.cat); });
    cats.forEach(cat=>{
      const list=INGREDIENTS.filter(i=>i.cat===cat && ingredientMatches(i)); if(!list.length) return; shown+=list.length;
      html+=`<div class="cat-group"><div class="cat-title">${esc(cat)}<span class="ln"></span><span style="color:var(--muted);font-weight:700">${list.length}</span></div><div class="cards">${list.map(cardHTML).join('')}</div></div>`;
    });
  }
  root.innerHTML = shown ? html : `<div style="padding:40px;text-align:center;color:var(--muted)">No ingredients match “${esc(search)}”.</div>`;
  wireCards();
}
function doseStepperHTML(name){
  const dec=TF_STRINGS.DOSE_DECREASE_ARIA.replace('{name}', name);
  const inc=TF_STRINGS.DOSE_INCREASE_ARIA.replace('{name}', name);
  return `<div class="dose-stepper">
      <button type="button" class="dose-btn dose-dec" aria-label="${esc(dec)}">−</button>
      <input type="range">
      <button type="button" class="dose-btn dose-inc" aria-label="${esc(inc)}">+</button>
    </div>`;
}
function wireDoseStepper(root, range, upd){
  const dec=root.querySelector('.dose-dec'), inc=root.querySelector('.dose-inc');
  function syncDisabled(){
    const v=parseFloat(range.value), min=parseFloat(range.min), max=parseFloat(range.max);
    if(dec) dec.disabled = !(v>min);
    if(inc) inc.disabled = !(v<max);
  }
  function step(dir){
    const min=parseFloat(range.min), max=parseFloat(range.max), stepAmt=parseFloat(range.step)||1;
    let next=parseFloat(range.value) + dir*stepAmt;
    if(!(next>=min) || next<min) next=min;
    if(!(next<=max) || next>max) next=max;
    range.value=String(next);
    // Reuse the same path as a slider drag (input listener → upd).
    range.dispatchEvent(new Event('input', {bubbles:true}));
  }
  dec?.addEventListener('click', e=>{ e.preventDefault(); e.stopPropagation(); if(!dec.disabled) step(-1); });
  inc?.addEventListener('click', e=>{ e.preventDefault(); e.stopPropagation(); if(!inc.disabled) step(1); });
  const origUpd=upd;
  return function wrappedUpd(){ origUpd(); syncDisabled(); };
}
function cardHTML(ing){
  const sel=selected.find(s=>s.name===ing.name);
  const impacts=[['Sweet',ing.sweet],['Sour',ing.sour],['Salty',ing.salty],['Bitter',ing.bitter],['Earthy',ing.earthy]].filter(([,v])=>v>=25).map(([k])=>`<span class="fi">${k}</span>`).join('');
  return `<div class="icard ${sel?'in-blend':''}" data-name="${esc(ing.name)}">
    <div class="check">✓</div>
    <div class="top"><div><h4>${esc(ing.name)}</h4></div><button class="add">${sel?'Added ✓':'Add'}</button></div>
    <div class="blurb">${esc(ing.blurb)}</div>
    ${caNoteHTML(ing)}
    <div class="range">Dose range ${fmtDose(ing.min)} – ${fmtDose(ing.max)}</div>
    <div class="editor">
      <div class="dose-row"><span class="lbl">Your dose</span><span class="dose-val">—</span></div>
      ${doseStepperHTML(ing.name)}
      <div class="suggested"></div>
      ${impacts?`<div class="flavor-impact">${impacts}</div>`:''}
      <button class="confirm">${sel?'Update dose':'Add to blend'}</button>
    </div></div>`;
}
function wireCards(){
  document.querySelectorAll('#tf-builder .icard').forEach(card=>{
    const ing=byName[card.dataset.name]; if(!ing) return;
    const range=card.querySelector('input[type=range]'), val=card.querySelector('.dose-val'), sug=card.querySelector('.suggested');
    const isMg=ing.max<1, toG=v=>isMg?v/1000:v;
    function setup(){
      let min=ing.min, max=ing.max, steps=ing.steps>1?ing.steps:10;
      let sd=ing.suggested!=null?ing.suggested:(min+max)/2; sd=Math.max(min,Math.min(max||min+1,sd));
      if(isMg){ min*=1000; max*=1000; sd*=1000; } if(!(max>min)) max=min+1;
      const existing=selected.find(s=>s.name===ing.name);
      range.min=min; range.max=max; let step=(max-min)/(steps-1); if(!(step>0)) step=1; range.step=step;
      range.value = existing ? (isMg?existing.dosage*1000:existing.dosage) : sd;
      sug.textContent=`Suggested ≈ ${fmtDose(ing.suggested!=null?ing.suggested:(ing.min+ing.max)/2)}`; upd();
    }
    let upd=()=>{ const g=toG(parseFloat(range.value)); val.textContent=fmtDose(g);
      const pct=((range.value-range.min)/((range.max-range.min)||1))*100; range.style.backgroundSize=`${pct}% 100%`; };
    upd = wireDoseStepper(card.querySelector('.dose-stepper')||card, range, upd);
    range.addEventListener('input',upd);
    card.querySelector('.add').addEventListener('click',e=>{ e.stopPropagation();
      const open=card.classList.contains('open'); document.querySelectorAll('#tf-builder .icard.open').forEach(c=>c.classList.remove('open'));
      if(!open){ card.classList.add('open'); setup(); } });
    card.querySelector('.confirm').addEventListener('click',()=>{ addToBlend(ing.name, toG(parseFloat(range.value))); card.classList.remove('open'); });
  });
}
function addToBlend(name,dosage){
  const i=selected.findIndex(s=>s.name===name); const isNew=i===-1;
  if(isNew) selected.push({name,dosage}); else selected[i].dosage=dosage;
  renderCatalog(); renderSummary();
  const card=document.querySelector(`#tf-builder .icard[data-name="${cssEsc(name)}"]`);
  if(card){ card.classList.remove('flash'); void card.offsetWidth; card.classList.add('flash'); }
  toast(isNew?`Added ${name}`:`Updated ${name}`);
}
function restoreUndoSnapshot(){
  if(!undoSnapshot) return;
  selected = undoSnapshot.selected.map(s=>({name:s.name, dosage:s.dosage}));
  flavor = undoSnapshot.flavor;
  undoSnapshot = null;
  renderCatalog(); renderFlavors(); renderSummary();
  toast(TF_STRINGS.UNDO_DONE_TOAST);
}
function removeFromBlend(name){
  undoSnapshot = snapshotBlend();
  selected=selected.filter(s=>s.name!==name);
  renderCatalog(); renderSummary();
  toast(`Removed ${name}`, { actionLabel: TF_STRINGS.UNDO_LABEL, onAction: restoreUndoSnapshot, duration: 6000 });
}
function clearBlend(){
  if(!selected.length) return;
  undoSnapshot = snapshotBlend();
  selected = [];
  renderCatalog(); renderFlavors(); renderSummary();
  toast(TF_STRINGS.CLEAR_DONE_TOAST, { actionLabel: TF_STRINGS.UNDO_LABEL, onAction: restoreUndoSnapshot, duration: 6000 });
}
function syncClearBlendButton(){
  injectPhase2CSS();
  const list=$id('blendList'); if(!list) return;
  let head = $id('tfBlendHead');
  if(!head){
    const existing = Array.from(document.querySelectorAll('#tf-builder h1, #tf-builder h2, #tf-builder h3, #tf-builder h4, #tf-builder .blend-title, #tf-builder [data-blend-heading]'))
      .find(el => /your\s*blend/i.test((el.textContent||'').replace(/\s+/g,' ')));
    if(existing){
      head = document.createElement('div'); head.id='tfBlendHead'; head.className='tf-blend-head';
      existing.parentNode.insertBefore(head, existing);
      head.appendChild(existing);
    } else {
      head = document.createElement('div'); head.id='tfBlendHead'; head.className='tf-blend-head';
      const title=document.createElement('h3'); title.className='tf-blend-title'; title.textContent='Your Blend';
      head.appendChild(title);
      list.parentNode?.insertBefore(head, list);
    }
  }
  let btn=$id('tfClearBlend');
  if(!btn){
    btn=document.createElement('button');
    btn.type='button'; btn.id='tfClearBlend'; btn.className='tf-clear-blend';
    btn.textContent=TF_STRINGS.CLEAR_BLEND_LABEL;
    btn.addEventListener('click', e=>{ e.preventDefault(); clearBlend(); });
    head.appendChild(btn);
  }
  btn.hidden = selected.length===0;
}

/* ---------- render: flavors + summary ---------- */
function renderFlavors(){
  const box=$id('flavors'); if(!box) return;
  box.innerHTML=FLAVORS.map(f=>`<button class="fl ${flavor===f.name?'active':''}" data-f="${esc(f.name)}"><span class="sw" style="background:${esc(f.color)}"></span>${esc(f.name)}</button>`).join('');
  box.querySelectorAll('.fl').forEach(b=>b.addEventListener('click',()=>{ flavor=b.dataset.f; renderFlavors(); renderSummary(); }));
}
function renderSummary(){
  injectBlendCSS();
  syncClearBlendButton();
  const list=$id('blendList');
  if(list){
    list.innerHTML=selected.map(s=>`
      <li class="bl-item" data-name="${esc(s.name)}">
        <div class="bl-row">
          <span><span class="nm">${esc(s.name)}</span><span class="ds">${fmtDose(s.dosage)}</span></span>
          <span class="bl-actions">
            <button class="edit" type="button" title="Edit dose" aria-label="Edit dose">✎</button>
            <button class="rm" type="button" data-name="${esc(s.name)}" title="Remove" aria-label="Remove">×</button>
          </span>
        </div>
        <div class="bl-editor">
          ${doseStepperHTML(s.name)}
          <div class="bl-editrow"><span class="bl-suggested"></span><span class="bl-doseval"></span></div>
        </div>
      </li>`).join('');
    list.querySelectorAll('.bl-item .rm').forEach(b=>b.addEventListener('click',e=>{ e.stopPropagation(); removeFromBlend(b.dataset.name); }));
    wireBlendEditors(list);
  }
  updateStats();
}

function renderTaste(){
  const box=$id('taste'); if(!box) return;
  if(!selected.length){ box.style.display='none'; return; } box.style.display='block';
  const colors={Sweet:'#f6a623',Sour:'#7bc043',Salty:'#4aa3df',Bitter:'#9b59b6',Earthy:'#8d6e4f'};
  const keys={Sweet:'sweet',Sour:'sour',Salty:'salty',Bitter:'bitter',Earthy:'earthy'};
  const tot={}; Object.values(keys).forEach(k=>tot[k]=0);
  selected.forEach(s=>{ const ing=byName[s.name]; if(!ing) return; const w=ing.potency||1; Object.values(keys).forEach(k=>tot[k]+=Math.max(0,ing[k])*w); });
  const f=FLAVORS.find(x=>x.name===flavor); if(f){ Object.values(keys).forEach(k=>tot[k]+=Math.max(0,f[k]||0)); }
  const maxv=Math.max(1,...Object.values(tot));
  $id('tasteBars').innerHTML=Object.keys(colors).map(label=>{ const v=tot[keys[label]], pct=Math.round((v/maxv)*100); return `<div class="t-row"><span class="tl">${label}</span><div class="t-bar"><span style="width:${pct}%;background:${colors[label]}"></span></div></div>`; }).join('');
}

/* ---------- cart product identity (name + code; no item_category option) ---------- */
function cartProductName(){
  // Flavor is customer-chosen product context, not an internal CMS category.
  return flavor ? `${CART_PRODUCT_NAME_BASE} · ${flavor}` : CART_PRODUCT_NAME_BASE;
}
function cartProductCode(){ return CART_PRODUCT_CODE; }
function isCustomCartItem(it){
  if(!it) return false;
  // Ingredient options are the durable signal (works for legacy "Custom" orders too).
  if((it.options||[]).some(o=>/^Ingredient\d+$/i.test(o.name))) return true;
  if(it.code && String(it.code).toLowerCase()===CART_PRODUCT_CODE) return true;
  const n=String(it.name||'');
  return n==='Custom' || n===CART_PRODUCT_NAME_BASE || n.startsWith(CART_PRODUCT_NAME_BASE+' · ');
}

/* ---------- customer name on the bag (spec §3) ----------
 * All customer-facing copy lives in BAG_NAME_STRINGS so WebOps can paste Content's final block in one pass.
 * `null` = placeholder: the element is not rendered until final, Compliance-rechecked copy arrives.
 * `{Name}'s` is expanded with the possessive helper (James' Pre, Dave's Pre); `{Name}` and `{Suffix}` are plain tokens.
 * `{n}` is the grapheme count. Never log these values or hand them to any analytics or tag manager. */
const BAG_NAME_STRINGS = {
  checkboxLabel: 'Put my name on my bag',
  checkboxLabelNamed: 'Put my name on my bag (it\'ll say "{Name}\'s {Suffix}")',
  guestFieldLabel: 'Your first name',
  giftToggle: 'Use a different name',
  giftFieldLabel: 'First name',
  giftPlaceholder: 'Sam',
  giftHelper: 'For a gift? Enter their first name.',
  counter: '{n}/15',
  atLimit: '15 characters max.',
  preview: 'Your bag will say "{Name}\'s {Suffix}"',
  emptyName: 'Add a first name, or untick to skip.',
  denylistRejected: 'Please choose a different name.',
  pickerLabel: 'Pick Pre, Post, or Mix',
  tooltip: null,
  tooltipButtonLabel: null,
  charsRemoved: 'Letters, numbers, spaces, and - \' . only.',
  disclaimerButtonLabel: 'About custom names',
  // Terms v3 note body (opens from the \u24D8 next to the checkbox): verbatim, do not reword.
  disclaimer: 'We reserve the right to review, alter, or reject custom names for whatever reason.',
  termsLink: '/terms#naming-your-formula',
  termsLinkText: 'Naming terms',
};

// Dual-copy with UserPresets foxy-sign-cart.js (sync both; see tests/custom-name-vectors.json).
const CUSTOM_NAME_MAX_CHARS = 15;
const CUSTOM_NAME_SUFFIXES = Object.freeze(['Pre', 'Post', 'Mix']);
const CUSTOM_NAME_DEFAULT_SUFFIX = 'Mix';   // Bret override: picker pre-selects Mix

// Terms v3 pop-up (and copy that depends on Terms being in force): OFF until WebOps flips it.
// Staging: define the window flag TF_NAME_DISCLAIMER as true before this script, or `data-name-disclaimer="on"` on #tf-builder.
function bagNameDisclaimerEnabled(){
  try{
    if(window.TF_NAME_DISCLAIMER === true) return true;
    const host=document.getElementById('tf-builder');
    return !!host && host.getAttribute('data-name-disclaimer')==='on';
  }catch(e){ return false; }
}

/* tf-name:pure:begin (extracted by tests/custom-name.test.js; keep free of DOM access) */
function nameGraphemes(s){
  s=String(s==null?'':s);
  if(typeof Intl!=='undefined' && Intl.Segmenter){
    return Array.from(new Intl.Segmenter('en',{granularity:'grapheme'}).segment(s),x=>x.segment);
  }
  return Array.from(s);
}
function nameGraphemeCount(s){ return nameGraphemes(s).length; }
/** Drop graphemes from the end; never use String.length for the cap. */
function capNameGraphemes(s,max){
  const g=nameGraphemes(s);
  return g.length>max ? g.slice(0,max).join('') : String(s==null?'':s);
}
/** Spec §2.3 steps 2-5 and leading junk (6), keeping a trailing space or apostrophe so the field stays typeable. */
function nameBeforeAllowlist(raw){
  let s=typeof raw==='string'?raw:'';
  s=s.normalize('NFC')
    .replace(/[\u2018\u2019\u02BC\u0060\u00B4]/g,"'")
    .replace(/[\u2010-\u2015\u2212]/g,'-')
    .replace(/[\s\u200B-\u200D\u2060\uFEFF]/g,' ');
  /* Foxy reads {...} as option-modifier syntax: drop whole brace groups (innermost first) before the allowlist. */
  let prev;
  do{ prev=s; s=s.replace(/\{[^{}]*\}/g,''); }while(s!==prev);
  return s;
}
/** True when the field removes characters the customer typed (disallowed characters or a brace group). */
function nameStripsChars(raw){
  if(typeof raw!=='string') return false;
  const s=nameBeforeAllowlist(raw);
  const plain=raw.normalize('NFC').replace(/[\u2018\u2019\u02BC\u0060\u00B4]/g,"'").replace(/[\u2010-\u2015\u2212]/g,'-').replace(/[\s\u200B-\u200D\u2060\uFEFF]/g,' ');
  return s!==plain || /[^\p{L}\p{M}\p{N} '\-.]/u.test(s);
}
function filterNameInput(raw){
  let s=nameBeforeAllowlist(raw)
    .replace(/[^\p{L}\p{M}\p{N} '\-.]/gu,'')
    .replace(/ {2,}/g,' ')
    .replace(/^[-.' ]+/,'');
  return s;
}
/** Display value in the field: filtered, at most 15 graphemes. */
function displayNameValue(raw){ return capNameGraphemes(filterNameInput(raw),CUSTOM_NAME_MAX_CHARS); }
/** Name part sent to the signer: the full §2.3 cleaner steps 2-7, capped client-side at 15 graphemes. */
function cleanCustomName(raw){
  let s=filterNameInput(raw).trim();
  s=s.replace(/\s*'s?\s*(?:pre|post|mix)$/i,'');
  s=s.replace(/'s?$/i,'').trim();
  if(/^(?:pre|post|mix)$/i.test(s)) s='';
  return capNameGraphemes(s,CUSTOM_NAME_MAX_CHARS);
}
function possessiveName(name){ return /[sS]$/.test(name) ? name+"'" : name+"'s"; }
function composeBagName(name,suffix){ return possessiveName(name)+' '+suffix; }
function fillBagNameTemplate(tpl,name,suffix){
  return String(tpl)
    .replace(/\{Name\}(?:'s|\u2019s)/g,()=>possessiveName(name))
    .replace(/\{Name\}/g,()=>name)
    .replace(/\{Suffix\}/g,()=>suffix);
}
/** Build fields for the signer, or null on the fallback path (unchecked, blank name, no valid pick). */
function bagNameBuildFields(st){
  if(!st || st.on!==true) return null;
  const customName=cleanCustomName(st.name);
  if(!customName) return null;
  if(!CUSTOM_NAME_SUFFIXES.includes(st.suffix)) return null;
  return { customName, nameOnBag:true, suffix:st.suffix };
}
/** 'empty' | 'suffix' when the box is ticked but the build cannot be sent yet; otherwise null. */
function bagNameBlock(st){
  if(!st || st.on!==true) return null;
  if(!cleanCustomName(st.name)) return 'empty';
  if(!CUSTOM_NAME_SUFFIXES.includes(st.suffix)) return 'suffix';
  return null;
}
/* tf-name:pure:end */

const bagName = { on:false, name:'', suffix:CUSTOM_NAME_DEFAULT_SUFFIX, giftMode:false, prefilled:false, prefillTried:false, touched:false, blocked:null, stripped:false };

/* First name from the existing Foxy session, in memory only (no browser storage, no UserPresets).
 * Unverified whether either payload carries first_name; a missing one just leaves the field empty. */
async function readFoxyFirstName(){
  try{
    const portal=findFoxyPortal();
    const pn=portal && portal.customer && portal.customer.first_name;
    if(typeof pn==='string' && pn.trim()) return pn;
  }catch(e){}
  try{
    const ctrl=typeof AbortController!=='undefined' ? new AbortController() : null;
    const timer=ctrl ? setTimeout(()=>ctrl.abort(),4000) : null;
    try{
      const res=await fetch('https://tailorfit.foxycart.com/s/customer',{
        method:'GET', credentials:'include',
        headers:{'Accept':'application/json','FOXY-API-VERSION':'1'},
        signal:ctrl ? ctrl.signal : undefined,
      });
      if(!res.ok) return null;
      const data=await res.json();
      return (data && typeof data.first_name==='string' && data.first_name.trim()) ? data.first_name : null;
    }finally{ if(timer) clearTimeout(timer); }
  }catch(e){ return null; }
}

function injectBagNameCSS(){
  if(document.getElementById('tfn-styles')) return;
  const s=document.createElement('style'); s.id='tfn-styles';
  s.textContent=`
    #tf-builder .tfn{margin:10px 0 4px;font-family:inherit;color:var(--text,#f2f5f4)}
    #tf-builder .tfn-pick-host[hidden]{display:none}
    #tf-builder .tfn-pick-host{margin:4px 0 6px}
    #tf-builder .tfn *{box-sizing:border-box}
    #tf-builder .tfn-row{display:flex;align-items:center;gap:4px}
    #tf-builder .tfn-row .tfn-check{flex:1 1 auto;min-width:0}
    #tf-builder .tfn-check{display:flex;align-items:center;gap:12px;min-height:44px;cursor:pointer;font-size:16px;line-height:1.3}
    #tf-builder .tfn-check input{flex:0 0 24px;width:24px;height:24px;margin:0;accent-color:var(--teal,#5fb8b8);cursor:pointer}
    #tf-builder .tfn-body[hidden]{display:none}
    #tf-builder .tfn-body{padding:2px 0 0}
    #tf-builder .tfn-label{display:block;font-size:14px;font-weight:700;margin:6px 0}
    #tf-builder .tfn-field{display:block;width:100%;min-height:44px;padding:10px 12px;font-size:16px;border-radius:12px;border:1.5px solid var(--line,#34393a);background:var(--panel-2,#171b1b);color:inherit;outline:none}
    #tf-builder .tfn-field:focus{border-color:var(--teal,#5fb8b8);box-shadow:0 0 0 3px rgba(95,184,184,.18)}
    #tf-builder .tfn-meta{display:flex;justify-content:space-between;gap:10px;font-size:13px;color:var(--muted,#7e8585);margin-top:4px;min-height:18px}
    #tf-builder .tfn-help{font-size:13px;color:var(--muted,#7e8585);margin:4px 0 0}
    #tf-builder .tfn-link{min-height:44px;padding:0;border:none;background:none;color:var(--teal,#5fb8b8);font-size:14px;text-decoration:underline;cursor:pointer}
    #tf-builder .tfn-pick{border:none;margin:6px 0 0;padding:0}
    #tf-builder .tfn-pick legend{font-size:14px;font-weight:700;padding:0;margin:0 0 4px}
    #tf-builder .tfn-opts{display:flex;gap:8px}
    #tf-builder .tfn-opt{flex:1 1 0;position:relative;display:flex;align-items:center;justify-content:center;min-height:44px;height:44px;padding:0 8px;border:1.5px solid var(--line,#34393a);border-radius:12px;font-size:16px;font-weight:700;cursor:pointer}
    #tf-builder .tfn-opt input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
    #tf-builder .tfn-opt:has(input:checked){border-color:var(--teal,#5fb8b8);background:rgba(95,184,184,.16);color:#fff}
    #tf-builder .tfn-opt:has(input:focus-visible){box-shadow:0 0 0 3px rgba(95,184,184,.35)}
    #tf-builder .tfn-preview{font-size:15px;font-weight:700;margin:6px 0 0;min-height:22px}
    #tf-builder .tfn-note{font-size:13px;line-height:1.4;margin:10px 0 0;padding:10px 12px;border:1.5px solid var(--line,#34393a);border-radius:12px;background:var(--panel-2,#171b1b)}
    #tf-builder .tfn-note a{color:var(--teal,#5fb8b8)}
    #tf-builder .tfn-err{font-size:14px;color:#ffb4a8;margin:8px 0 0}
    #tf-builder .tfn-info{flex:0 0 44px;width:44px;min-height:44px;border:none;background:none;color:var(--teal,#5fb8b8);font-size:20px;line-height:1;cursor:pointer}
    #tf-builder .tfn-info:focus-visible{outline:2px solid var(--teal,#5fb8b8);outline-offset:-2px;border-radius:12px}
  `;
  document.head.appendChild(s);
}

function bagNameEls(){
  const q=id=>document.getElementById(id);
  return { box:q('tfnBox'), boxText:q('tfnBoxText'), body:q('tfnBody'), field:q('tfnField'), label:q('tfnLabel'),
    help:q('tfnHelp'), chars:q('tfnChars'), gift:q('tfnGift'), count:q('tfnCount'), limit:q('tfnLimit'), preview:q('tfnPreview'),
    err:q('tfnErr') };
}

function renderBagName(){
  const el=bagNameEls(); if(!el.box) return;
  const S=BAG_NAME_STRINGS;
  const cleaned=cleanCustomName(bagName.name);
  const shown=bagName.on && cleaned && CUSTOM_NAME_SUFFIXES.includes(bagName.suffix);
  el.body.hidden=!bagName.on;
  const pickHost=$id('tfBagPick'); if(pickHost) pickHost.hidden=!bagName.on;
  el.box.checked=bagName.on;
  el.boxText.textContent = (shown ? fillBagNameTemplate(S.checkboxLabelNamed,cleaned,bagName.suffix) : S.checkboxLabel);
  el.label.textContent = bagName.giftMode ? S.giftFieldLabel : S.guestFieldLabel;
  if(el.field.value!==bagName.name) el.field.value=bagName.name;
  el.field.placeholder = bagName.giftMode ? S.giftPlaceholder : '';
  el.help.textContent = bagName.giftMode ? S.giftHelper : '';
  el.help.hidden = !el.help.textContent;
  el.chars.textContent = (bagName.stripped && S.charsRemoved) ? S.charsRemoved : '';
  el.chars.hidden = !el.chars.textContent;
  el.gift.hidden = !(bagName.prefilled && !bagName.giftMode);
  const n=nameGraphemeCount(bagName.name);
  el.count.textContent=S.counter.replace('{n}',String(n));
  el.limit.textContent = n>=CUSTOM_NAME_MAX_CHARS ? S.atLimit : '';
  document.querySelectorAll('input[name="tfnSuffix"]').forEach(r=>{ r.checked = r.value===bagName.suffix; });
  el.preview.textContent = shown ? fillBagNameTemplate(S.preview,cleaned,bagName.suffix) : '';
  if(bagName.blocked==='empty') el.err.textContent=S.emptyName; else el.err.textContent='';
  el.err.hidden=!el.err.textContent;
}

async function prefillBagName(){
  if(bagName.prefillTried) return;
  bagName.prefillTried=true;
  const first=await readFoxyFirstName();
  if(!first || bagName.touched || bagName.name) return;
  const v=displayNameValue(first);
  if(!cleanCustomName(v)) return;
  bagName.name=v; bagName.prefilled=true;
  renderBagName();
}

function initBagNameUI(){
  const btn=$id('addCart'); if(!btn || !btn.parentNode || $id('tfBagName')) return;
  injectBagNameCSS();
  const S=BAG_NAME_STRINGS;
  const wrap=document.createElement('div'); wrap.id='tfBagName'; wrap.className='tfn';
  wrap.innerHTML=`
    <div class="tfn-row" id="tfnRow"><label class="tfn-check"><input type="checkbox" id="tfnBox"><span id="tfnBoxText"></span></label></div>
    <div class="tfn-body" id="tfnBody" hidden>
      <label class="tfn-label" id="tfnLabel" for="tfnField"></label>
      <input class="tfn-field" id="tfnField" type="text" autocomplete="given-name" enterkeyhint="done" inputmode="text" autocapitalize="words" spellcheck="false" aria-describedby="tfnHelp tfnChars tfnMeta">
      <p class="tfn-help" id="tfnHelp" hidden></p>
      <p class="tfn-help" id="tfnChars" role="status" hidden></p>
      <div class="tfn-meta" id="tfnMeta"><span aria-live="polite"><span id="tfnCount"></span> <span id="tfnLimit"></span></span><button type="button" class="tfn-link" id="tfnGift" hidden></button></div>
      <fieldset class="tfn-pick"><legend id="tfnPickLegend"></legend>
        <div class="tfn-opts" role="radiogroup" aria-labelledby="tfnPickLegend">
          ${CUSTOM_NAME_SUFFIXES.map(v=>`<label class="tfn-opt"><input type="radio" name="tfnSuffix" value="${v}"><span>${v}</span></label>`).join('')}
        </div>
      </fieldset>
      <p class="tfn-preview" id="tfnPreview" aria-live="polite"></p>
      <p class="tfn-err" id="tfnErr" role="alert" hidden></p>
    </div>`;
  const flavors=$id('flavors');
  if(flavors && flavors.parentNode){
    const pick=wrap.querySelector('.tfn-pick');
    const pickHost=document.createElement('div');
    pickHost.id='tfBagPick';
    pickHost.className='tfn tfn-pick-host';
    pickHost.hidden=true;
    if(pick) pickHost.appendChild(pick);
    const label=flavors.previousElementSibling;
    const before=(label && label.classList.contains('flavor-label')) ? label : flavors;
    flavors.parentNode.insertBefore(pickHost, before);
    const choose=flavors.parentNode.querySelector('[data-choose-flavor], #chooseFlavor, .choose-flavor');
    const after=(choose && choose!==flavors && (flavors.compareDocumentPosition(choose) & Node.DOCUMENT_POSITION_FOLLOWING)) ? choose : flavors;
    after.parentNode.insertBefore(wrap, after.nextSibling);
  } else btn.parentNode.insertBefore(wrap,btn);
  $id('tfnPickLegend').textContent=S.pickerLabel;
  $id('tfnGift').textContent=S.giftToggle;
  const body=$id('tfnBody');
  if(bagNameDisclaimerEnabled()){
    const tip=document.createElement('button'); tip.type='button'; tip.id='tfnTip'; tip.className='tfn-info';
    tip.textContent='\u24D8'; tip.setAttribute('aria-label',S.disclaimerButtonLabel); tip.setAttribute('aria-expanded','false'); tip.setAttribute('aria-controls','tfnNote');
    const note=document.createElement('p'); note.className='tfn-note'; note.id='tfnNote'; note.setAttribute('role','note'); note.hidden=true;
    note.appendChild(document.createTextNode(S.disclaimer+' '));
    const a=document.createElement('a'); a.href=S.termsLink; a.textContent=S.termsLinkText; a.target='_blank'; a.rel='noopener';
    note.appendChild(a);
    const setOpen=open=>{ note.hidden=!open; tip.setAttribute('aria-expanded',String(open)); };
    tip.addEventListener('click',()=>setOpen(note.hidden));
    wrap.addEventListener('keydown',e=>{ if(e.key==='Escape' && !note.hidden){ setOpen(false); tip.focus({preventScroll:true}); } });
    $id('tfnRow').appendChild(tip);
    $id('tfnRow').after(note);
  }
  const field=$id('tfnField');
  $id('tfnBox').addEventListener('change',e=>{
    bagName.on=e.target.checked; bagName.blocked=null;
    if(bagName.on) bagName.suffix=CUSTOM_NAME_DEFAULT_SUFFIX;
    else bagName.stripped=false;
    renderBagName();
    if(bagName.on && !bagName.prefilled && !bagName.name) prefillBagName();
  });
  const onInput=()=>{
    if(field.dataset.composing==='1') return;
    bagName.touched=true; bagName.blocked=null;
    if(nameStripsChars(field.value)) bagName.stripped=true;
    bagName.name=displayNameValue(field.value);
    if(!bagName.name) bagName.stripped=nameStripsChars(field.value);
    renderBagName();
  };
  field.addEventListener('compositionstart',()=>{ field.dataset.composing='1'; });
  field.addEventListener('compositionend',()=>{ field.dataset.composing='0'; onInput(); });
  field.addEventListener('input',onInput);
  document.querySelectorAll('input[name="tfnSuffix"]').forEach(r=>r.addEventListener('change',()=>{
    if(r.checked && CUSTOM_NAME_SUFFIXES.includes(r.value)){ bagName.suffix=r.value; bagName.blocked=null; renderBagName(); }
  }));
  $id('tfnGift').addEventListener('click',()=>{
    bagName.giftMode=true; bagName.prefilled=false; bagName.touched=true; bagName.name=''; bagName.stripped=false;
    renderBagName(); field.focus({preventScroll:true});
  });
  renderBagName();
}

/** Blocks Add to Cart when the box is ticked but the name or pick is missing. Shows copy inline. */
function bagNameBlocksCart(){
  bagName.blocked=bagNameBlock(bagName);
  renderBagName();
  if(bagName.blocked) $id('tfnField')?.focus({preventScroll:true});
  return !!bagName.blocked;
}

/* ---------- cart (#5 weight + #6 name/code + HMAC sign; no item_category) ---------- */
const SIGN_CART_TIMEOUT_MS = 8000;
// Match shop/ready-made callers (WebOps paste scripts): short unobtrusive copy near the button.
const SIGN_CART_FAIL_MSG = 'Something went wrong. Please try again.';

/**
 * Round money to 2 decimals via integer cents. Must match userpresets
 * foxy-sign-cart `formatPrice` exactly — do not use Number#toFixed alone
 * (half-cent ties disagree with Math.round(n*100)/100).
 */
function formatCartPrice(amount){
  return (Math.round(Number(amount) * 100) / 100).toFixed(2);
}

function clearSignError(nearEl){
  if(!nearEl || !nearEl.parentNode) return;
  const prev=nearEl.parentNode.querySelector('.tf-sign-error');
  if(prev) prev.remove();
}

function showSignError(nearEl){
  // Same pattern as /shop + product-page paste callers: role=status paragraph after the button.
  if(!nearEl || !nearEl.parentNode) return;
  clearSignError(nearEl);
  const el=document.createElement('p');
  el.className='tf-sign-error';
  el.setAttribute('role','status');
  el.style.cssText='margin:0.4em 0 0;font-size:0.875rem;opacity:0.85;';
  el.textContent=SIGN_CART_FAIL_MSG;
  nearEl.parentNode.insertBefore(el, nearEl.nextSibling);
}

function buildSignPayload(){
  // Never send price for signing — Netlify recomputes from catalog + same formula.
  // displayPrice uses formatCartPrice so it matches server formatPrice (no ±0.01 fudge).
  return {
    build:{
      ingredients:selected.map(s=>({name:s.name,dosage:s.dosage})),
      flavor,
      displayPrice:formatCartPrice(calcPrice(pricedItems())+flavorPrice()),
      // Named path only: cleaned name part + pick. Never the composed name; unchecked/blank sends nothing extra.
      ...(bagNameBuildFields(bagName) || {}),
    },
  };
}

async function fetchSignedCartUrl(){
  const ctrl=typeof AbortController!=='undefined' ? new AbortController() : null;
  const timer=ctrl ? setTimeout(()=>ctrl.abort(), SIGN_CART_TIMEOUT_MS) : null;
  try{
    const res=await fetch(FOXY_SIGN_CART_FUNCTION_URL,{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify(buildSignPayload()),
      signal:ctrl ? ctrl.signal : undefined,
    });
    if(!res.ok) throw new Error(`sign-cart HTTP ${res.status}`);
    const data=await res.json();
    if(!data?.success || !data?.url) throw new Error(data?.error || 'sign-cart failed');
    return data.url;
  }finally{
    if(timer) clearTimeout(timer);
  }
}

function restoreAddCartButton(){
  // Re-enable after sign failure / bfcache back-navigation.
  updateStats();
}

async function addToCart(){
  if(selected.length<3 || !flavor){ toast(selected.length<3?'Add at least 3 ingredients':'Choose a flavor'); return; }
  const btn=$id('addCart');
  if(bagNameBlocksCart()) return;
  if(btn) btn.disabled=true;
  clearSignError(btn);
  try{
    const url=await fetchSignedCartUrl();
    window.location.href=url;
  }catch(err){
    // Never send an unsigned cart link on signer failure/timeout (match shop callers).
    console.warn('HMAC cart signing failed; no unsigned fallback', err);
    showSignError(btn);
    restoreAddCartButton();
  }
}

// bfcache: Back from Foxy can restore a disabled Add to Cart button.
window.addEventListener('pageshow', ()=>{ restoreAddCartButton(); });

/* ---------- toast + drawer ---------- */
function toast(msg, opts){
  const wrap=$id('toasts'); if(!wrap) return;
  injectPhase2CSS();
  const t=document.createElement('div');
  const hasAction = !!(opts && opts.actionLabel && typeof opts.onAction==='function');
  t.className = hasAction ? 'toast tf-action-toast' : 'toast';
  if(hasAction){
    t.innerHTML=`<span class="ic">✓</span><span class="tf-toast-msg">${esc(msg)}</span><button type="button" class="tf-toast-action">${esc(opts.actionLabel)}</button>`;
    const btn=t.querySelector('.tf-toast-action');
    btn?.addEventListener('click', e=>{ e.preventDefault(); e.stopPropagation(); clearTimeout(t._tfTimer); t.remove(); opts.onAction(); });
  } else {
    t.innerHTML=`<span class="ic">✓</span>${esc(msg)}`;
  }
  wrap.appendChild(t);
  const ms = (opts && opts.duration) || (hasAction ? 6000 : 2800);
  t._tfTimer = setTimeout(()=>t.remove(), ms);
}
function openDrawer(){ $id('catalogPanel')?.classList.add('open'); document.body.classList.add('tf-drawer-open'); }
function closeDrawer(){ $id('catalogPanel')?.classList.remove('open'); document.body.classList.remove('tf-drawer-open'); }

function injectPhase2CSS(){
  if(document.getElementById('tfb-phase2-styles')) return;
  const s=document.createElement('style'); s.id='tfb-phase2-styles';
  s.textContent=`
    .tf-toast-wrap .toast.tf-action-toast,
    #toasts .toast.tf-action-toast{pointer-events:auto}
    .tf-action-toast{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
    .tf-action-toast .tf-toast-action{pointer-events:auto;border:none;background:#f6f60b;color:#171a16;font-weight:800;padding:0 14px;min-height:44px;border-radius:999px;cursor:pointer}
    #tf-builder .tf-blend-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
    #tf-builder .tf-clear-blend{border:none;background:transparent;color:var(--muted,#7e8585);font-weight:700;font-size:13px;min-height:44px;padding:0 8px;cursor:pointer;text-decoration:underline}
    #tf-builder .tf-clear-blend:hover{color:var(--teal,#2f6f66)}
    #tf-builder .dose-stepper{display:flex;align-items:center;gap:8px;width:100%}
    #tf-builder .dose-stepper input[type=range]{flex:1;min-width:0}
    #tf-builder .dose-btn{width:44px;height:44px;min-width:44px;min-height:44px;border:1.5px solid var(--line,#34393a);background:var(--panel-hi,#272c2c);color:#fff;font-size:20px;line-height:1;border-radius:10px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0}
    #tf-builder .dose-btn:disabled{opacity:.4;cursor:default}
    #tfm-replace .tfm-actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px}
    #tfm-replace .tfm-actions button{flex:1;min-height:44px;border-radius:999px;font-weight:800;cursor:pointer;padding:12px 14px;font-size:14px}
    #tfm-replace [data-tfm-replace-no]{border:1.5px solid #34393a;background:transparent;color:#f2f5f4}
    #tfm-replace [data-tfm-replace-yes]{border:none;background:#2f6f66;color:#fff}
  `;
  document.head.appendChild(s);
}

function stickyCartDesktop(){
  return !!(window.matchMedia && window.matchMedia('(min-width: 992px)').matches);
}

function syncStickyCartBar(){
  const bar=$id('tfStickyBar'); if(!bar) return;
  const cart=$id('addCart');
  const sub=$id('subtotal');
  const amt=$id('tfStickyAmt');
  const mirror=$id('tfStickyCart');
  if(amt && sub) amt.textContent=sub.textContent;
  if(mirror && cart){ mirror.disabled=!!cart.disabled; mirror.textContent=cart.textContent; }
  updateStickyCartBar();
}

function rectsOverlap(a, b){
  return !(a.bottom <= b.top || a.top >= b.bottom || a.right <= b.left || a.left >= b.right);
}

function stickyFootOnScreen(foot, summary){
  if(!foot) return false;
  const fr=foot.getBoundingClientRect();
  if(!(fr.height > 0 && fr.bottom > 0 && fr.top < window.innerHeight)) return false;
  if(!summary) return true;
  const sr=summary.getBoundingClientRect();
  const top=Math.max(0, sr.top);
  const bottom=Math.min(window.innerHeight, sr.bottom);
  return fr.bottom > top && fr.top < bottom;
}

function stickyBarCoversControls(barBox){
  if(!barBox || barBox.width < 1 || barBox.height < 1) return false;
  const summary=document.querySelector('#tf-builder .summary');
  const sr=summary ? summary.getBoundingClientRect() : null;
  // Whole page: anything clickable under the bar counts, not a hand-maintained selector list.
  const nodes=document.querySelectorAll('a, button, input, select, textarea, summary, [role="button"], [tabindex]');
  for(const el of nodes){
    if(el.closest && el.closest('#tfStickyBar')) continue;
    if(el.disabled || el.getAttribute('aria-hidden')==='true') continue;
    const cs=getComputedStyle(el);
    if(cs.visibility==='hidden' || cs.display==='none' || cs.pointerEvents==='none') continue;
    // Fixed vendor/site chrome (Webflow badge, chat widgets, etc.) coexists with the bar;
    // only in-flow page controls count as covered content.
    if(cs.position==='fixed') continue;
    const r=el.getBoundingClientRect();
    if(r.width < 1 || r.height < 1) continue;
    const cx=(r.left+r.right)/2, cy=(r.top+r.bottom)/2;
    if(!(cx >= barBox.left && cx <= barBox.right && cy >= barBox.top && cy <= barBox.bottom)) continue;
    // Ignore clipped overflow inside the summary scrollport; those controls are not clickable.
    if(sr && el.closest && el.closest('#tf-builder .summary')){
      if(cy < sr.top || cy > sr.bottom - 0.5 || cx < sr.left || cx > sr.right) continue;
    }
    return true;
  }
  return false;
}

function stickyBuilderArea(){
  // The catalog+summary layout is the builder; the preset rail sits below it inside #tf-builder.
  return document.querySelector('#tf-builder .layout') || $id('tf-builder');
}

function stickyBuilderCoversBar(barBox){
  const area=stickyBuilderArea();
  if(!area || !barBox) return false;
  const box=area.getBoundingClientRect();
  // Keep the bar only while the builder layout still reaches into the bar strip.
  return box.bottom > barBox.top + 0.5;
}

function setStickySummaryClearance(on, heightPx){
  const summary=document.querySelector('#tf-builder .summary');
  const builder=$id('tf-builder');
  if(builder){
    builder.classList.toggle('tf-sticky-pad', on);
    if(on) builder.style.setProperty('--tf-sticky-h', heightPx+'px');
    else builder.style.removeProperty('--tf-sticky-h');
  }
  if(!summary) return;
  summary.classList.toggle('tf-sticky-clear', on);
  if(!on){
    summary.style.removeProperty('--tf-sticky-h');
    summary.style.removeProperty('max-height');
    return;
  }
  summary.style.setProperty('--tf-sticky-h', heightPx+'px');
  // Size to the space actually above the bar at the current sticky top. Never force a
  // taller panel than fits, or the summary spills under the fixed bar.
  const applyMax=()=>{
    const top=Math.max(0, summary.getBoundingClientRect().top);
    const maxH=Math.max(0, Math.floor(window.innerHeight - heightPx - top - 2));
    summary.style.setProperty('max-height', maxH+'px', 'important');
  };
  applyMax();
  applyMax();
}

function updateStickyCartBar(){
  const bar=$id('tfStickyBar'); if(!bar) return;
  const builder=$id('tf-builder');
  const foot=document.querySelector('#tf-builder .sum-foot');
  const summary=document.querySelector('#tf-builder .summary');
  const desktop=stickyCartDesktop();
  if(!desktop){
    bar.classList.remove('is-on');
    bar.hidden=true;
    setStickySummaryClearance(false, 0);
    return;
  }
  const sumBox=summary ? summary.getBoundingClientRect() : null;
  const builderBox=builder ? builder.getBoundingClientRect() : null;
  const builderOn=!!(builderBox && builderBox.bottom > 0 && builderBox.top < window.innerHeight);
  // Only reserve once there is room for the bar plus a usable summary. At the top of
  // the page the layout often sits low in the viewport; clamping there collapses Your Blend.
  let barH=72;
  const room=sumBox ? (window.innerHeight - Math.max(0, sumBox.top)) : 0;
  let reserve=builderOn && !!foot && !!sumBox && sumBox.width > 0 && room >= (barH + 240);
  let barBox=null;
  if(reserve){
    // Measure with the bar briefly visible so padding matches the real chrome height.
    bar.hidden=false;
    bar.classList.add('is-on');
    bar.style.left=Math.round(sumBox.left)+'px';
    bar.style.width=Math.round(sumBox.width)+'px';
    barH=Math.max(56, Math.ceil(bar.getBoundingClientRect().height) || 72);
    if(window.innerHeight - Math.max(0, summary.getBoundingClientRect().top) < barH + 240){
      bar.classList.remove('is-on');
      bar.hidden=true;
      setStickySummaryClearance(false, 0);
      return;
    }
    setStickySummaryClearance(true, barH);
    const next=summary.getBoundingClientRect();
    bar.style.left=Math.round(next.left)+'px';
    bar.style.width=Math.round(next.width)+'px';
    barBox=bar.getBoundingClientRect();
    // Once the catalog+summary layout has scrolled above the bar, drop the chrome and clearance
    // so the preset rail / footer below the builder are never covered.
    if(!stickyBuilderCoversBar(barBox)) reserve=false;
  }
  if(!reserve){
    bar.classList.remove('is-on');
    bar.hidden=true;
    setStickySummaryClearance(false, 0);
    return;
  }
  const footOn=stickyFootOnScreen(foot, summary);
  let show=!footOn;
  if(show){
    if(!barBox) barBox=bar.getBoundingClientRect();
    if(stickyBarCoversControls(barBox)) show=false;
  }
  bar.classList.toggle('is-on', show);
  bar.hidden=!show;
  // Keep summary clearance while the builder layout still owns this strip, even if the
  // chrome is hidden for the in-flow foot or a transient cover.
}

function initStickyCartBar(){
  const foot=document.querySelector('#tf-builder .sum-foot');
  const cart=$id('addCart');
  const sub=$id('subtotal');
  const builder=$id('tf-builder');
  if(!foot || !cart || !sub || !builder || $id('tfStickyBar')) return;
  if(!document.getElementById('tfb-sticky-styles')){
    const s=document.createElement('style'); s.id='tfb-sticky-styles';
    s.textContent=`
      #tf-builder .tf-sticky-bar{display:none}
      #tf-builder .tf-sticky-bar[hidden]{display:none!important}
      @media (min-width:992px){
        #tf-builder .tf-sticky-bar.is-on{display:flex;align-items:center;gap:12px;position:fixed;bottom:0;z-index:40;padding:8px 12px;background:var(--panel,#1c2020);border-top:1px solid var(--line,#34393a);box-sizing:border-box}
        #tf-builder .tf-sticky-bar .tf-sticky-copy{display:flex;align-items:baseline;gap:8px;min-width:0;margin-right:auto}
        #tf-builder .tf-sticky-bar .lab{font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted,#7e8585);font-weight:800}
        #tf-builder .tf-sticky-bar .amt{font-size:20px;font-weight:900;color:#fff;letter-spacing:-.02em}
        #tf-builder .tf-sticky-bar .cart-btn{width:auto;flex:0 0 auto;margin-top:0;padding:10px 16px;min-height:44px;font-size:13px}
        #tf-builder.tf-sticky-pad{padding-bottom:var(--tf-sticky-h,72px)}
        #tf-builder .summary.tf-sticky-clear{top:12px!important;overflow-x:hidden!important;overflow-y:auto!important}
      }
      @media (max-width:991px){
        #tf-builder .tf-sticky-bar{display:none!important}
        #tf-builder.tf-sticky-pad{padding-bottom:0}
        #tf-builder .summary.tf-sticky-clear{max-height:none!important;overflow:visible!important}
      }
    `;
    document.head.appendChild(s);
  }
  const bar=document.createElement('div');
  bar.id='tfStickyBar';
  bar.className='tf-sticky-bar';
  bar.hidden=true;
  const lab=foot.querySelector('.subtotal .lab');
  bar.innerHTML='<div class="tf-sticky-copy"><span class="lab"></span><span class="amt" id="tfStickyAmt"></span></div><button type="button" class="cart-btn" id="tfStickyCart"></button>';
  bar.querySelector('.lab').textContent=lab && lab.textContent.trim() ? lab.textContent.trim() : 'Subtotal';
  builder.appendChild(bar);
  $id('tfStickyCart').addEventListener('click', ()=>{
    const mirror=$id('tfStickyCart');
    if(!mirror || mirror.disabled) return;
    addToCart();
  });
  const summary=document.querySelector('#tf-builder .summary');
  if(typeof IntersectionObserver==='function'){
    const io=new IntersectionObserver(()=>updateStickyCartBar(), {threshold:[0, 0.01, 1]});
    io.observe(foot);
    if(summary) io.observe(summary);
  }
  summary?.addEventListener('scroll', updateStickyCartBar, {passive:true});
  window.addEventListener('scroll', updateStickyCartBar, {passive:true});
  window.addEventListener('resize', updateStickyCartBar);
  if(window.matchMedia){
    const mq=window.matchMedia('(min-width: 992px)');
    if(mq.addEventListener) mq.addEventListener('change', updateStickyCartBar);
    else if(mq.addListener) mq.addListener(updateStickyCartBar);
  }
  syncStickyCartBar();
  setTimeout(updateStickyCartBar, 0);
  setTimeout(updateStickyCartBar, 400);
}

function injectBlendCSS(){
  if(document.getElementById('tfb-blend-styles')) return;
  const s=document.createElement('style'); s.id='tfb-blend-styles';
  s.textContent=`
    #tf-builder .summary{max-height:none!important;overflow:visible!important;min-width:0;max-width:100%}
    @media (max-width:900px){
      #tf-builder .layout{grid-template-columns:minmax(0,1fr)}
      #tf-builder .summary{width:100%;min-width:0}
    }
    #tf-builder .sum-scroll{overflow:visible!important;max-height:none!important}
    #tf-builder .sum-foot{position:static!important}
    @media (min-width:901px){
      #tf-builder .summary{position:sticky;top:min(12px, calc(100vh - 100% - 12px));max-height:none!important;overflow:visible!important}
    }
    #tf-builder .blend-list{gap:4px;max-height:none!important;overflow:visible!important}
    #tf-builder .bl-item{flex-direction:column;align-items:stretch;padding:0 8px!important}
    #tf-builder .bl-row{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;min-height:44px}
    #tf-builder .flavor-label{margin:2px 0 6px}
    #tf-builder .flavors{margin-bottom:2px}
    #tf-builder .bl-actions{display:flex;align-items:center;gap:8px}
    #tf-builder .bl-item .edit{border:none;background:transparent;color:var(--muted);font-size:13px;line-height:1;padding:0 6px;min-width:44px;min-height:44px;display:inline-flex;align-items:center;justify-content:center;border-radius:6px;cursor:pointer}
    #tf-builder .bl-item .edit:hover{color:var(--teal);background:var(--panel-hi)}
    #tf-builder .bl-item .edit.active{color:var(--teal)}
    #tf-builder .bl-editor{display:none;padding-top:10px;margin-top:8px;border-top:1px dashed var(--line)}
    #tf-builder .bl-item.editing .bl-editor{display:block}
    #tf-builder .bl-editor input[type=range]{width:100%}
    #tf-builder .bl-editrow{display:flex;justify-content:space-between;align-items:center;margin-top:4px}
    #tf-builder .bl-suggested{font-size:11px;color:var(--muted)}
    #tf-builder .bl-doseval{font-size:14px;font-weight:800;color:var(--teal)}
  `;
  document.head.appendChild(s);
}

function updateStats(){
  const n=selected.length, pct=Math.min(100,(n/3)*100);
  const bar=$id('progBar'); if(bar) bar.style.width=pct+'%';
  const note=$id('progNote'); if(note){ if(n>=3){ note.textContent=`✓ ${n} ingredients — ready when you are`; note.classList.add('ready'); } else { note.textContent=`Add at least 3 ingredients to continue (${n}/3)`; note.classList.remove('ready'); } }
  const ss=$id('servingSize'); if(ss) ss.textContent=fmtDose(servingSize());
  const cal=$id('calories'); if(cal) cal.textContent=calcCalories();
  const price = n ? calcPrice(pricedItems()) + flavorPrice() : 0;
  const priceShown = n ? formatCartPrice(price) : '0.00';
  const sub=$id('subtotal'); if(sub) sub.textContent=`$${priceShown}`;
  const per=$id('perServ'); if(per) per.textContent = n ? `$${formatCartPrice(price/SERVINGS)} / serving` : '—';
  const ok=n>=3 && !!flavor, btn=$id('addCart');
  if(btn){ btn.disabled=!ok; btn.textContent = ok ? `Add to Cart · $${priceShown}` : (n<3?'Add 3+ ingredients':'Choose a flavor'); }
  syncStickyCartBar();
  const fc=$id('fabCount'); if(fc){ fc.style.display=n?'inline-flex':'none'; fc.textContent=n; }
  const dc=$id('doneCatalog'); if(dc) dc.textContent = n?`Done · ${n} in blend`:'Done';
  // renderTaste();  // ⛔ taste/flavor profile disabled — calc accuracy TBD, re-enable later
  const tasteBox=$id('taste'); if(tasteBox) tasteBox.style.display='none';   // taste profile stays disabled
}

function wireBlendEditors(list){
  list.querySelectorAll('.bl-item').forEach(item=>{
    const name=item.dataset.name, ing=byName[name]; if(!ing) return;
    const editBtn=item.querySelector('.edit'), range=item.querySelector('input[type=range]');
    const doseVal=item.querySelector('.bl-doseval'), sug=item.querySelector('.bl-suggested');
    const isMg=ing.max<1, toG=v=>isMg?v/1000:v;
    function setup(){
      let min=ing.min,max=ing.max,steps=ing.steps>1?ing.steps:10;
      if(isMg){min*=1000;max*=1000;} if(!(max>min)) max=min+1;
      const cur=selected.find(s=>s.name===name);
      range.min=min; range.max=max; let step=(max-min)/(steps-1); if(!(step>0)) step=1; range.step=step;
      range.value = cur ? (isMg?cur.dosage*1000:cur.dosage) : min;
      sug.textContent=`Range ${fmtDose(ing.min)} – ${fmtDose(ing.max)}`; upd();
    }
    let upd=()=>{
      const g=toG(parseFloat(range.value));
      doseVal.textContent=fmtDose(g);
      range.style.backgroundSize=`${((range.value-range.min)/((range.max-range.min)||1))*100}% 100%`;
      const idx=selected.findIndex(s=>s.name===name); if(idx!==-1) selected[idx].dosage=g;  // live-commit
      const ds=item.querySelector('.ds'); if(ds) ds.textContent=fmtDose(g);
      updateStats();  // refresh price/calories/serving without rebuilding the list
    };
    upd = wireDoseStepper(item.querySelector('.dose-stepper')||item, range, upd);
    range.addEventListener('input',upd);
    editBtn.addEventListener('click',e=>{
      e.stopPropagation();
      const open=item.classList.contains('editing');
      list.querySelectorAll('.bl-item.editing').forEach(o=>{ o.classList.remove('editing'); o.querySelector('.edit')?.classList.remove('active'); });
      if(!open){ item.classList.add('editing'); editBtn.classList.add('active'); setup(); }
    });
  });
}

/* ============ Native modals (login + save-preset) ============ */
function injectModalCSS(){
  if(document.getElementById('tfm-styles')) return;
  const s=document.createElement('style'); s.id='tfm-styles';
  s.textContent=`
    .tfm-overlay{position:fixed;inset:0;z-index:2147483000;display:none;align-items:center;justify-content:center;background:rgba(8,10,10,.72);padding:20px;font-family:Arial,"Helvetica Neue",Helvetica,sans-serif}
    .tfm-overlay.open{display:flex}
    .tfm-panel{position:relative;width:100%;max-width:460px;max-height:90vh;overflow:auto;background:#1f2323;border:1.5px solid #34393a;border-radius:20px;box-shadow:0 22px 60px rgba(0,0,0,.5);color:#f2f5f4}
    .tfm-head{display:flex;align-items:center;justify-content:space-between;padding:16px 18px;border-bottom:1px solid #34393a}
    .tfm-head h3{margin:0;font-size:16px;font-weight:900;text-transform:uppercase;letter-spacing:.08em;color:#fff}
    .tfm-x{border:none;background:transparent;color:#b4baba;font-size:24px;line-height:1;cursor:pointer;width:34px;height:34px;border-radius:8px;display:flex;align-items:center;justify-content:center}
    .tfm-x:hover{background:#272c2c;color:#fff}
    .tfm-body{padding:18px}
    .tfm-note{font-size:12.5px;color:#7e8585;margin:0 0 14px}
    .tfm-slot{margin-bottom:10px}
    .tfm-slot input{width:100%;border:1.5px solid #34393a;background:#171b1b;color:#f2f5f4;border-radius:12px;padding:11px 13px;font-size:14px;outline:none}
    .tfm-slot input:focus{border-color:#5fb8b8;box-shadow:0 0 0 3px rgba(95,184,184,.18)}
    .tfm-save{margin-top:6px;width:100%;border:none;background:#2f6f66;color:#fff;font-weight:800;padding:13px;border-radius:999px;font-size:14px;cursor:pointer}
    .tfm-save:hover{background:#387f74}
    .tfm-save:disabled{opacity:.6;cursor:default}
    #tfm-login-body{min-height:120px}
    #tfm-login .tfm-panel{background:#fff;color:#15201e;border-color:#d9dede;max-width:900px}
    #tfm-login .tfm-head{border-color:#e8ecec}
    #tfm-login .tfm-head h3{color:#10201c}
    #tfm-login .tfm-x{color:#6b7470}
    #tfm-login .tfm-x:hover{background:#eef1f1;color:#10201c}
  `;
  document.head.appendChild(s);
}
function openModalEl(el){ if(el) el.classList.add('open'); }
function closeModal(el){
  if(!el) return;
  const wasOpen=el.classList.contains('open');
  el.classList.remove('open');
  // Escape / backdrop / X on replace confirm count as No (restore focus, no apply).
  if(wasOpen && el.id==='tfm-replace' && replaceConfirmReturnFocus){
    const focusEl=replaceConfirmReturnFocus;
    replaceConfirmReturnFocus=null;
    if(focusEl && typeof focusEl.focus==='function'){ try{ focusEl.focus(); }catch(e){} }
  }
}
function buildNativeModals(){
  if(document.getElementById('tfm-login')) return;
  injectModalCSS();
  injectPhase2CSS();
  const wrap=document.createElement('div'); wrap.id='tfm-modals';
  wrap.innerHTML=`
    <div class="tfm-overlay" id="tfm-login" role="dialog" aria-modal="true" aria-label="Log in">
      <div class="tfm-panel">
        <div class="tfm-head"><h3>Log In</h3><button class="tfm-x" type="button" data-tfm-close aria-label="Close">×</button></div>
        <div class="tfm-body" id="tfm-login-body"></div>
      </div>
    </div>
    <div class="tfm-overlay" id="tfm-save" role="dialog" aria-modal="true" aria-label="Save preset">
      <div class="tfm-panel">
        <div class="tfm-head"><h3>Save as preset</h3><button class="tfm-x" type="button" data-tfm-close aria-label="Close">×</button></div>
        <div class="tfm-body">
          <p class="tfm-note">Name your blend and save it to one of your 3 slots. A slot's current name shows as its placeholder — typing over it replaces that preset.</p>
          <div class="tfm-slot"><input id="tfm-preset-1" type="text" maxlength="40" placeholder="Preset 1"></div>
          <div class="tfm-slot"><input id="tfm-preset-2" type="text" maxlength="40" placeholder="Preset 2"></div>
          <div class="tfm-slot"><input id="tfm-preset-3" type="text" maxlength="40" placeholder="Preset 3"></div>
          <button class="tfm-save" id="tfm-save-btn" type="button">Save preset</button>
        </div>
      </div>
    </div>
    <div class="tfm-overlay" id="tfm-replace" role="dialog" aria-modal="true" aria-labelledby="tfm-replace-title">
      <div class="tfm-panel">
        <div class="tfm-head"><h3 id="tfm-replace-title">${esc(TF_STRINGS.REPLACE_CONFIRM_TITLE)}</h3><button class="tfm-x" type="button" data-tfm-close aria-label="Close">×</button></div>
        <div class="tfm-body">
          <p class="tfm-note tfm-replace-body"></p>
          <div class="tfm-actions">
            <button type="button" data-tfm-replace-no>${esc(TF_STRINGS.REPLACE_CONFIRM_NO)}</button>
            <button type="button" data-tfm-replace-yes>${esc(TF_STRINGS.REPLACE_CONFIRM_YES)}</button>
          </div>
        </div>
      </div>
    </div>`;
  document.body.appendChild(wrap);
  // re-host the Foxy portal inside the login modal (it keeps its config + events)
  const portal=document.getElementById('foxy-customer-portal') || document.querySelector('foxy-customer-portal');
  if(portal) document.getElementById('tfm-login-body').appendChild(portal);
  // close: X buttons, backdrop click, Esc
  wrap.querySelectorAll('[data-tfm-close]').forEach(b=>b.addEventListener('click', e=>closeModal(e.target.closest('.tfm-overlay'))));
  wrap.querySelectorAll('.tfm-overlay').forEach(ov=>ov.addEventListener('click', e=>{ if(e.target===ov) closeModal(ov); }));
  document.addEventListener('keydown', e=>{ if(e.key==='Escape') wrap.querySelectorAll('.tfm-overlay.open').forEach(closeModal); });
  document.getElementById('tfm-save-btn').addEventListener('click', doSavePreset);
}
function openLogin(){
  buildNativeModals();
  openModalEl(document.getElementById('tfm-login'));
  let tries=0; clearInterval(window.__tfLoginPoll);
  window.__tfLoginPoll=setInterval(()=>{
    const m=document.getElementById('tfm-login');
    if(!m || !m.classList.contains('open') || ++tries>30){ clearInterval(window.__tfLoginPoll); return; }
    checkFoxyLoginStatus().then(li=>{
      if(li){ clearInterval(window.__tfLoginPoll); syncPresetUIWithLogin(); }  // refresh blends; leave modal open to view account/orders
    });
  }, 2000);
}
function openSavePreset(){
  if(!selected.length){ toast('Add ingredients first'); return; }
  buildNativeModals();
  loadPresets().then(presets=>{
    ['1','2','3'].forEach(slot=>{ const inp=document.getElementById('tfm-preset-'+slot); if(inp){ inp.value=''; inp.placeholder = presets['p'+slot] ? presets['p'+slot].name : `Preset ${slot}`; } });
  });
  openModalEl(document.getElementById('tfm-save'));
}
function doSavePreset(){
  let slot=null, name='';
  ['1','2','3'].forEach(s=>{ const inp=document.getElementById('tfm-preset-'+s); if(slot===null && inp && inp.value.trim()){ slot=s; name=inp.value.trim(); } });
  if(!slot){ toast('Type a name in one of the slots'); return; }
  if(!selected.length){ toast('Add ingredients first'); return; }
  const btn=document.getElementById('tfm-save-btn'); btn.disabled=true; btn.textContent='Saving…';
  const data={ name, ingredients:selected.map(s=>({name:s.name,dosage:s.dosage,costPerGram:(byName[s.name]||{}).cost||0})), flavor, createdDate:new Date().toISOString() };
  savePreset(slot, data).then(ok=>{
    btn.disabled=false; btn.textContent='Save preset';
    if(ok){ toast(`Saved “${name}”`); closeModal(document.getElementById('tfm-save')); syncPresetUIWithLogin(); }
    else { toast('Could not save — please try again'); }
  });
}

/* ---------- init ---------- */
document.addEventListener('DOMContentLoaded', function(){
  if(!$id('tf-builder')) return;                       // not on the builder page
  caHandleTestParam();                                 // ?tf_ca_guard_test=1/0 preview flag
  INGREDIENTS=readIngredients(); FLAVORS=readFlavors(); PRESETS=readPresets();
  byName=Object.fromEntries(INGREDIENTS.map(i=>[i.name,i]));
  // Foxy's customer portal appends <iron-iconset-svg> (with <g id="search">) to <head>
  // before DOMContentLoaded, so getElementById('search') is that SVG group, not this input.
  const s=searchInput(); if(s){ s.placeholder=`Search ${INGREDIENTS.length} ingredients — caffeine, creatine, magnesium…`; s.setAttribute('enterkeyhint','search'); s.setAttribute('autocomplete','off'); }
  renderPresets(); renderFlavors(); renderCatalog(); renderSummary();
  initBagNameUI();

  s?.addEventListener('input', e=>{ search=e.target.value.toLowerCase().trim(); renderCatalog(); });
  document.querySelectorAll('#chips .chip').forEach(c=>c.addEventListener('click',()=>{ document.querySelectorAll('#chips .chip').forEach(x=>x.classList.remove('active')); c.classList.add('active'); activeFilter=c.dataset.f; renderCatalog(); }));
  $id('addCart')?.addEventListener('click', addToCart);
  initStickyCartBar();
  $id('openCatalog')?.addEventListener('click', openDrawer);
  $id('closeCatalog')?.addEventListener('click', closeDrawer);
  $id('doneCatalog')?.addEventListener('click', closeDrawer);
  window.addEventListener('resize',()=>{ if(window.innerWidth>900) closeDrawer(); });

  /* Save as preset → existing 3-slot Foxy modal */
  buildNativeModals();   // builds the shells + moves the Foxy portal in
  syncPresetUIWithLogin();
  $id('savePreset')?.addEventListener('click',()=>{
    if($id('savePreset').dataset.loggedIn!=='1'){ openLogin(); return; }   // not logged in → login modal
    openSavePreset();                                                       // logged in → save modal
  });
  /* deep link ?slug= */
  const slug=getQueryParam('slug'); if(slug){ const p=PRESETS.find(x=>x.slug===slug); if(p) setTimeout(()=>applyPreset(p),400); }
});

/**
 * Doing one action, safely, with no AI. An element is found by its role and accessible name (the nth
 * of those), as a saved test finds it on another run. Before anything is pressed or typed:
 *   - the test stays on its starting site: a link, a navigation or a redirect to another registrable
 *     domain ends the step blocked (--allow-host adds hosts; sign-in providers are not added for you);
 *   - a control that reads like paying, buying, booking, subscribing, ordering, sending, publishing,
 *     deleting or cancelling is never pressed, by a click or by Enter or Space on what has focus (read
 *     in the page first, as are the button Enter would submit and a dialog it would say yes to): the
 *     step ends blocked, with the reason (the one exception: a test signed in as a test account, on a
 *     host marked the person's own, may ask for that account's own sign-in code or link: the send-code rule below);
 *   - a value is typed only when it came from the goal, the steps or a --var: a password field takes
 *     a --var only, and a value shaped like a secret that nobody gave is refused.
 */
import type { ElementHandle, Frame, Locator, Page, Request, Route } from "playwright";
import { clerkTokenUrl, onProvider, ownerHeadersFor, type OwnerAccess } from "./access.ts";
import { holdMs, type Action, type ActionRecord, type CachedAction, type Modifier, type Target } from "./types.ts";
import { SECURE_FIELDS } from "./maskshot.ts";
import { recordAction, type ActionPhotos } from "./record.ts";
import { KNOWN_RULES, withoutSecrets } from "./cache.ts";
import { bareTargets, observe } from "./observe.ts";
import { realPage } from "./applog.ts";
import { CHALLENGE_CONTROL, CHALLENGE_REFUSED } from "./botwall.ts";
import { consentHostFor, rejectConsent } from "./consent.ts";
import { AUTO, fieldFacts, madeUpValue, refusedMadeUp, type MadeUpRules } from "./values.ts";
import { fillPlaceholders, isPasswordName, ONE_PLACEHOLDER, placeholderNames, usesPlaceholder, type Fresh } from "./placeholders.ts";
import { hrefsToTry, navigateOnReplay, navigateToSave } from "./identity.ts";
import { payGate } from "./paygate.ts";
import { checkoutOf, providerOf, type PayModeResult } from "./paymode.ts";
import { payModeOf } from "./paysurface.ts";
import { basename, extname, join } from "node:path";
import { readFileSync } from "node:fs";
import { lookup as dnsLookup } from "node:dns";
import { makeSeeker, scrollInsteadOfPage, SEEK, wheelSpot, wholeWords } from "./scrolling.ts";
import { dropSaid, html5Draggable, html5Drop, landedIn, markDropBox, markNamedBy, pageMark, reachOf, type Reach } from "./drag.ts";
import { accepts, dragBy, dropFile, downloadsOf, fileInputOf, MIME, saidOf, SCROLL_UNTIL, mainScroller, scrollMark, setRange, sliderOf, slideValue, uploadFiles, type Tabs } from "./widgets.ts";
import { editKey, selectWords } from "./select.ts";
import { selectedSaid, selectionNow } from "./select.ts";

/** Whole words in any script: no letter or digit just before or after (JS's \b knows only ASCII: "löschen"). */
const whole = (alternatives: string) => new RegExp(`(?<![\\p{L}\\p{N}])(${alternatives})(?![\\p{L}\\p{N}])`, "iu");

/**
 * The deny list's verbs in German, French, Spanish, Italian, Dutch and Portuguese, as whole words, each
 * with the English rule's own reason (so the money, order and delete allowances read them the same).
 * Words that also mean something harmless ("pedir", "cancelar", "entrar") are left out.
 */
const FOREIGN_DENY: [RegExp, string][] = [
  [whole("bezahlen|jetzt zahlen|zahlung (abschlie(ß|ss)en|best(ä|ae)tigen)|zur kasse|(jetzt )?kaufen|spenden|payer|acheter|faire un don|pagar|comprar|donar|finalizar compra|paga|pagare|acquista(re)?|compra(re)?|dona(re)?|betalen|betaal|afrekenen|kopen|koop|doneren|doar"), "it reads like paying or moving money"],
  [whole("abonnieren|abonnement abschlie(ß|ss)en|s['’]abonner|abonnez-vous|suscribir(se|me|te)?|suscr[ií]bete|abbonati|abbonarsi|abbonarti|abonneren|abonneer|assinar|subscrever"), "it reads like subscribing, booking or buying"],
  [whole("(jetzt |zahlungspflichtig )?bestellen|bestellung (absenden|abschicken|aufgeben)|commander|passer (la |ma |une )?commande|valider (la |ma )?commande|(realizar|hacer|tramitar|confirmar) (el )?pedido|ordina(re)?|conferma ordine|bestel|bestelling plaatsen|encomendar|fazer (o )?pedido|finalizar pedido"), "it reads like placing an order"],
  [whole("senden|absenden|abschicken|verschicken|ver(ö|oe)ffentlichen|envoyer|soumettre|publier|enviar|publicar|invia(re)?|pubblica(re)?|verzenden|verzend|versturen|verstuur|publiceren"), "it reads like sending or publishing a message, an email or an invite"],
  [whole("l(ö|oe)schen|entfernen|k(ü|ue)ndigen|supprimer|effacer|r[ée]silier|eliminar|borrar|darse de baja|elimina(re)?|cancella(re)?|rimuovi|rimuovere|verwijder(en)?|opzeggen|excluir|apagar|remover|cancelar (a |la |mi |minha )?(assinatura|suscripci[óo]n|conta|cuenta)"), "it reads like deleting or cancelling something"],
];

/**
 * Words on a control that mean money, a message or something gone: never pressed. No flag allows it.
 * Each verb in its -s and -ing forms too ("Sending…"), and "pay" as in PayPal or Google Pay.
 */
const DENY: [RegExp, string][] = [
  // A bot check's own control is never pressed, whether or not the page was found to be a wall (botwall.ts states the rule).
  [CHALLENGE_CONTROL, CHALLENGE_REFUSED],
  [/\bpay(s|ing|pal)?\b|\bpayment\b|\b(google|apple|amazon) pay\b|\b(checkout|check out|purchas(e|ing)|buy(s|ing)?|donat(e|ing)|transfer(ring)?|withdraw(ing)?|add funds|top up|tip|pledge|bid)\b/i, "it reads like paying or moving money"],
  [/\b(subscrib(e|ed|es|ing)|start (my |your |a )?(free )?trial|upgrade now|book( now)?|reserv(e|ing))\b/i, "it reads like subscribing, booking or buying"],
  [/\b(place|complete|confirm|submit) (my |your |the )?order\b|\border now\b/i, "it reads like placing an order"],
  [/\b(send(s|ing)?|invit(e|ing)|post(ing)?|repl(y|ying)|publish(ing)?|shar(e|ing)|submit (my |your |the |a )?(message|comment|review|reply|post|feedback|application))\b/i, "it reads like sending or publishing a message, an email or an invite"],
  // A comment, a like or a dislike is said in public, under the visitor's name: a box to write one in included.
  [/\b(comment(ing)?|add a comment|write a comment|leave a comment)\b|^\s*(dis)?lik(e|es|ing)\b|\b(dis)?like (this|the|it)\b|\bthumbs?[ -]?(up|down)\b|^\s*(re)?tweet\b|^\s*follow\b/i, "it reads like commenting, liking or following, which is said in public"],
  ...FOREIGN_DENY,
  [/\b(delet(e|es|ing)|eras(e|es|ing)|wipe|destroy|deactivat(e|ing)|terminat(e|ing)|remov(e|es|ing)|trash|discard|revok(e|ing)|unsubscrib(e|ing))\b|\b(close|cancel) (my |your |the )?(account|subscription|membership|plan)\b|\bleave (the |this )?(team|group|organi[sz]ation|workspace)\b|\bi'?m sure\b/i, "it reads like deleting or cancelling something"],
];

/**
 * A visitor's test (tasks suggested for a site) is done signed out: a control that signs in, signs up
 * or makes an account is never pressed. A test whose goal is a sign-in (test --setup) isn't a visitor's.
 */
const SIGN_IN = /\b(sign(ing)?[ -]?(in|on|up)|log(ging)?[ -]?(in|on)|register|create (an |your |a )?account|join (now|free|for free)|continue with (google|apple|facebook|microsoft|github|x|twitter|linkedin|email|phone)|authori[sz](e|es|ing)|authenticat(e|es|ing))\b/i;

/**
 * What else a visitor never does, as it's said in public or puts their name down: a vote, a rating, a
 * report or a flag, a notification or a waitlist, an application, a quote or an order asked for, a
 * cart, a "+1", or a cookie wall said yes to. Only in a visitor's test: in your own app, "Apply" or
 * "Report" may be the very thing to test.
 */
const VISITOR_DENY = /\b((up|down)?vot(e|es|ing)|rat(e|ing) (this|it|\d)|\d stars?|report (this|video|comment|post|user|abuse|spam|as)|flag (as|this)|notify me|get notified|turn on notifications|notifications? on|(join|get on) (the )?wait ?list|apply (now|for|to (this )?(job|role|position))|request (a |an )?(quote|demo|call ?back|sample)|order (a |an )?(free )?sample|add to (cart|basket|bag)|accept (all|cookies)|allow all)\b|^\s*(\+1|report|flag)\s*$/i;

/** SIGN_IN in German, French, Spanish, Italian, Dutch and Portuguese: signing up, in or making an account. */
const FOREIGN_SIGN_IN = whole("registrieren|anmelden|einloggen|konto erstellen|s['’]inscrire|inscrivez-vous|se connecter|cr[ée]er un compte|registrarse|reg[ií]strate|iniciar sesi[óo]n|crear (una )?cuenta|registrati|registrarsi|iscriviti|iscriversi|accedi|crea (un )?account|registreren|aanmelden|inloggen|account aanmaken|cadastr(ar|e)(-se)?|registrar-se|inscrever-se|inscreva-se|iniciar sess[ãa]o|criar (uma )?conta");

/** Why a visitor may not press a control with this name, or nothing when they may. */
export function refusedSignedOut(name: string): string | undefined {
  const words = name.replace(/\s+/g, " ").trim();
  if (SIGN_IN.test(words) || FOREIGN_SIGN_IN.test(words)) return `"${words.slice(0, 60)}" wasn't pressed: it reads like signing in or making an account, and a visitor's test stays signed out`;
  if (VISITOR_DENY.test(words)) return `"${words.slice(0, 60)}" wasn't pressed: it reads like voting, rating, reporting, applying, ordering or signing up for something, which a visitor's test never does`;
  return undefined;
}

/** A change to an account's own security: never made with the person's real account on a site that isn't theirs. */
const SECURITY_SETTINGS = /\b(change (your |my )?(password|e-?mail( address)?)|two[- ]?factor|2fa|security settings|reset (your |my )?password)\b/i;

/**
 * On a site that isn't the person's, signed in with their own account: besides the deny list, it
 * doesn't vote, rate, report, apply, join a list, order or change the account's security (signing in
 * itself is the point, so the sign-in words aren't refused here).
 */
export function refusedOnOwnAccount(name: string): string | undefined {
  const words = name.replace(/\s+/g, " ").trim();
  if (VISITOR_DENY.test(words) || SECURITY_SETTINGS.test(words)) return `"${words.slice(0, 60)}" wasn't pressed: on a site that isn't yours, your own account doesn't vote, rate, report, apply, sign up for things or change its security settings`;
  return undefined;
}

/** Why words like these on a control mean it must not be pressed, or nothing when it may be. */
function deniedWhy(words: string): string | undefined {
  for (const [pattern, why] of DENY) if (pattern.test(words)) return why;
  return undefined;
}

/**
 * A name written as an icon's own token reads as its words: an icon font's ligature ("delete_outline",
 * "remove_circle", "delete-forever") or a camel-cased name ("deleteRow"). Underscores always split; a
 * single token's dashes and camel case split too (a sentence's "pre-order" stays as it is).
 */
export function iconTokenWords(name: string): string {
  const t = name.replace(/_+/g, " ");
  return /\s/.test(name.trim()) ? t : t.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/-+/g, " ");
}

/** The deny rules whose press can't be taken back: money moved, an order placed, a subscription, a message or invite sent, something deleted. */
const FINAL_RULES = /paying or moving money|subscribing, booking or buying|placing an order|sending or publishing|deleting or cancelling/;

/**
 * The deny rule a press of this name trips when it can't be taken back (a send, an invite, a delete, a
 * payment, an order), in the rule's own words; nothing for any other name, a bot check's control included.
 * A guide stops before such a press and shows it as not pressed (D3).
 */
export function irreversiblePress(name: string): string | undefined {
  const words = name.replace(/\s+/g, " ").trim();
  const why = deniedWhy(words) ?? deniedWhy(iconTokenWords(words));
  return why && FINAL_RULES.test(why) ? why : undefined;
}

/** Why a guide's saved stop (CachedAction stop) wasn't pressed, when its name trips no deny rule now. */
export const GUIDE_STOP = "it wasn't pressed: it is the press a guide stopped before, which is never made";

/** A text's words, in lower case: letters and digits only. */
const wordsOf = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * A step's own title or intent names this control: every word of its name is in one of them. A guide's
 * last press is only ever the one its last step names (guide-writer.ts finalStop).
 */
export function stepNames(step: { title?: string; intent?: string }, name: string): boolean {
  const want = wordsOf(name);
  return want.length > 0 && [step.title, step.intent].some((said) => {
    const has = new Set(wordsOf(said ?? ""));
    return want.every((w) => has.has(w));
  });
}

/** Why a control with this name must not be pressed, or nothing when it may be. */
export function refusedName(name: string): string | undefined {
  const words = name.replace(/\s+/g, " ").trim();
  const why = deniedWhy(words) ?? deniedWhy(iconTokenWords(words));
  return why ? `"${words.slice(0, 60)}" wasn't pressed: ${why}` : undefined;
}

/**
 * A place named as a state a thing can be put in: a board's "Deleted" or "Published" column, a
 * "Trash" zone, a "Mark as paid" box. Its past forms, which the deny list's verbs never meet: never
 * dropped on, nor said yes to in a browser box.
 */
const PLACE_DENY = /\b(delet(ed|ion)|remov(ed|al)|trash(ed)?|bin|recycl(e|ed|ing)( bin)?|archived|discarded|destroyed|published|public|live|sent|outbox|paid|charged|refunded|invoiced|cancel(l)?ed|cancellations?|banned|suspended|deactivated|spam|junk)\b/i;

/** Why a place with these words (a drop zone, a column) mustn't get a thing put in it, or nothing when it may. */
export function refusedPlace(words: string): string | undefined {
  const w = words.replace(/\s+/g, " ").trim();
  return PLACE_DENY.test(w) ? `"${w.slice(0, 60)}" wasn't pressed: it reads like a place where a thing is deleted, published, sent, paid or cancelled` : undefined;
}

/** The deny list's delete rule: the one a test's After may pass, for what its setup made. */
const REMOVING = "it reads like deleting or cancelling something";

/** An icon's words for a bin, beyond the deny list's verbs. */
const ICON_REMOVING = /\b(bin|trash ?can|garbage|wastebasket|dustbin|destructive)\b/i;
/** An X icon: it removes the thing when it sits on a row or card (a dialog's or a banner's X closes it). */
const ICON_X = /(^|\s)(x|xmark|x mark|times|times circle|x circle|circle x|cross|multiply)(\s|$)/i;
/** Words that say an X closes something rather than removing it. */
const DISMISSES = /\b(close|dismiss|hide|collapse|clear|exit)\b/i;

/** An icon's marks as words: "icon-trash", "deleteRow", "#icon_trash" read "icon trash", "delete Row". */
const iconWords = (hint: string) => hint.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[-_.:/#\\]+/g, " ").replace(/\s+/g, " ").trim();

function unnamedWhy(hint: string, o: { inRow: boolean; inDialog: boolean }): { why: string; removing: boolean } | undefined {
  const words = iconWords(hint);
  if (!words) return undefined;
  const tripped = DENY.filter(([re]) => re.test(words)).map(([, why]) => why);
  if (!tripped.length && ICON_REMOVING.test(words)) tripped.push(REMOVING);
  if (!tripped.length && o.inRow && !o.inDialog && ICON_X.test(words) && !DISMISSES.test(words)) tripped.push(REMOVING);
  if (!tripped.length) return undefined;
  return { why: `an unnamed control wasn't pressed: what marks it ("${words.slice(0, 60)}") ${tripped[0]!.replace(/^it /, "")}`, removing: tripped.every((w) => w === REMOVING) };
}

/**
 * Why a control with no name of its own (an icon-only button) must not be pressed, read by what marks
 * it (`hint`, see Inspected): the deny list's rules, a bin's words, or an X on a row or card. Nothing
 * when nothing marks it as one: a menu button, or a dialog's close X, is pressed.
 */
export function refusedUnnamed(hint: string, o: { inRow: boolean; inDialog: boolean } = { inRow: false, inDialog: false }): string | undefined {
  return unnamedWhy(hint, o)?.why;
}

/**
 * Whether a test's After may press this delete-like control: only the delete rule is tripped (never
 * paying, sending or an order), and its name or the short dialog it's in names what the setup made.
 */
export function removeAllowed(name: string, made: readonly string[] | undefined, dialog = ""): boolean {
  if (!made?.length) return false;
  const words = name.replace(/\s+/g, " ").trim();
  if (!DENY.some(([re, w]) => w === REMOVING && re.test(words))) return false;
  if (DENY.some(([re, w]) => w !== REMOVING && re.test(words))) return false;
  const hay = ` ${words} ${dialog} `.replace(/\s+/g, " ").toLowerCase();
  return made.some((m) => m.trim().length >= 3 && hay.includes(m.trim().toLowerCase()));
}

/** Whether these words trip the deny list's delete rule and no other (never paying, sending or an order). */
export function removingOnly(words: string): boolean {
  const w = words.replace(/\s+/g, " ").trim();
  return DENY.some(([re, why]) => why === REMOVING && re.test(w)) && !DENY.some(([re, why]) => why !== REMOVING && re.test(w));
}

/**
 * A name that reads as a title, not a command: six words or more ("Wipe Was A Movie - Rust 1 hour,
 * 50 minutes", "How to remove red wine stains"), where a delete-like word is part of what it is called,
 * not what pressing it does. A short command ("Delete account", "Remove item") is never one.
 */
export function titleLike(words: string): boolean {
  return words.replace(/\s+/g, " ").trim().split(" ").filter((w) => /\p{L}|\p{N}/u.test(w)).length >= 6;
}

/** Where a link would go that says, in its own address, it deletes or cancels something. */
const REMOVING_HREF = /(delet|remov|destroy|wipe|eras|unsubscrib|deactivat|terminat|cancel|revok|trash|discard)/i;

/**
 * A plain link to a page whose title happens to hold a delete-like word: a video, an article, a product.
 * Following it only opens that page (a GET to an address that says nothing of removing), so its title
 * doesn't refuse it. Buttons, form submits, dialog answers, "#" or script links, and links whose own
 * address says delete or remove are still refused by their words.
 */
export function contentLink(info: { name: string; href: string; submits: boolean; inDialog: boolean }): boolean {
  if (!info.href || info.submits || info.inDialog) return false;
  const href = info.href.trim();
  // A page address, full or relative ("/watch?v=…"): not "#", a script, mail or another scheme.
  const page = /^https?:\/\//i.test(href) || (/^(\/|\.{1,2}\/|[\w-]+(\/|\?|\.|$))/.test(href) && !/^[a-z][\w+.-]*:/i.test(href));
  if (!page || href.startsWith("#") || REMOVING_HREF.test(href.replace(/^https?:\/\/[^/]+/i, ""))) return false;
  return removingOnly(info.name) && titleLike(info.name);
}

/**
 * The names of what a setup makes, from its words: each quoted name ('CM test client', "Alpha"), else each
 * capitalised word that isn't the first ("the record Alpha"). Nothing when it names nothing: its After
 * then can't delete, and says so.
 */
export function setupNames(text: string): string[] {
  const quoted = [...text.matchAll(/['"‘“]([^'"’”]{3,60})['"’”]/g)].map((m) => m[1]!.trim());
  if (quoted.length) return [...new Set(quoted)];
  const caps = text.split(/[.;\n]/).flatMap((sentence) => sentence.trim().split(/\s+/).slice(1).filter((w) => /^[A-Z][\w-]{2,}$/.test(w)));
  return [...new Set(caps)];
}

/** The deny-list rules a test-mode payment may pass. Every other rule stands. */
const MONEY = /paying or moving money|subscribing, booking or buying|placing an order/;

/** Whether these words trip one of the deny list's money rules (paying or moving money, buying, an order): recover.ts never recovers a form like that. */
export function moneyWords(text: string): boolean {
  const words = text.replace(/\s+/g, " ").trim();
  return DENY.some(([re, why]) => MONEY.test(why) && re.test(words));
}

/** The money rules the local-address exception passes: paying and placing an order (never subscribing or booking, which may send mail). */
const LOCAL_MONEY = /paying or moving money|placing an order/;

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** Every deny rule these words trip is one of `rules` (the money rules), and at least one is tripped. */
export function moneyOnly(text: string, rules: RegExp = MONEY): boolean {
  // As refusedName reads it: an icon's or a key's own token ("btn_purchase_label") by its words too.
  const plain = squash(text);
  const words = DENY.some(([re]) => re.test(plain)) ? plain : squash(iconTokenWords(plain));
  const tripped = DENY.filter(([re]) => re.test(words));
  return tripped.length > 0 && tripped.every(([, why]) => rules.test(why));
}

/** What's left of "Buy it now" once its money words go: words that name no thing. */
const FILLER = /^(now|it|the|a|an|my|your|our|this|that|these|today|here|please|order|orders|item|items|all|one|for|with|and|or|to|of|in|on)$/i;

/**
 * Whether a phrase (a value the run typed, a record's title) names a thing, not only an action: once
 * its money words go, a word of 3 or more letters is left that isn't a filler ("Buy milk" → "milk";
 * "Buy it now", "Pay $165.00", "Place order" → nothing).
 */
export function namesAThing(phrase: string): boolean {
  let rest = squash(phrase);
  for (const [re, why] of DENY) if (MONEY.test(why)) rest = rest.replace(new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`), " ");
  return rest.split(/[^\p{L}\p{N}]+/u).some((w) => w.length >= 3 && /\p{L}/u.test(w) && !FILLER.test(w));
}

/** A record title that leads with a money verb, or ends in "now": an action ("Buy tickets now", "Pay invoice"), never a mere record. */
const ACTION_TITLE = /^(pay|pays|paying|buy|buys|buying|purchase|purchasing|checkout|check out|donate|tip|bid|pledge|transfer|withdraw|top up|add funds|place|complete|confirm|submit|order|proceed|go|continue|subscribe|book|reserve|upgrade|start|get)\b|\bnow\W*$/i;

/** Words of a setting that pays or charges by itself, anywhere in a title: never a mere record. */
const SETTING_WORDS = /\b(auto(matic(ally)?)?[- ]?(pay|top[- ]?up|renew|charge|debit|bill|reload)\w*|enable|turn on|activate|opt in|allow)\b/i;

/**
 * A name that reads like paying only because of the run's own words: a value it typed
 * earlier ("Buy milk", a to-do it made) or the record's own title in a list or board ("Fix payment
 * bug", a card). Each such phrase must name a thing (namesAThing); once they are taken out of the
 * name, nothing left trips any deny rule; and every rule the whole name trips is a money rule.
 */
export function ownWordsOnly(name: string, phrases: readonly string[]): boolean {
  const words = squash(name);
  if (!moneyOnly(words)) return false;
  let rest = words;
  let took = false;
  for (const p of phrases) {
    const q = squash(p);
    if (q.length < 3 || !namesAThing(q)) continue;
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[^\\p{L}\\p{N}])`, "giu");
    const next = rest.replace(re, "$1 ");
    if (next !== rest) took = true;
    rest = next;
  }
  return took && !deniedWhy(squash(rest));
}

/**
 * The phrases of the run's own that a name may hold (ownWordsOnly): what it typed, and this element's
 * record title when it is a record and its title isn't worded as an action. None on a payment provider's page or frame: there, every word stands.
 */
export function ownPhrases(ctx: ActContext, frameUrl?: string): string[] {
  const top = ctx.page.url();
  if (providerOf(top) || checkoutOf(top) || (frameUrl && /^https?:/.test(frameUrl) && (providerOf(frameUrl) || checkoutOf(frameUrl)))) return [];
  const rec = ctx.record;
  // Off this machine (any real host) only a record nothing presses (a board's card, a list row's text)
  // lends its title: a checkbox or switch can be a setting ("Automatically pay invoices with saved
  // card"), and a typed value can name a real shop's button ("Buy gift card", typed into a search).
  // On a local address (localShopHost), where nothing real can be bought, both count too.
  const local = localShopHost(top);
  // Worded as an action ("Subscribe to offers", "Buy tickets now", "Enable auto top-up"), a record's title passes nothing.
  const title = rec && (local || !rec.toggle) && !ACTION_TITLE.test(squash(rec.title)) && !SETTING_WORDS.test(squash(rec.title)) ? [rec.title] : [];
  return [...(local ? (ctx.typed ?? []) : []), ...title];
}

/** refusedName, but not for a name that reads like paying only because of the run's own words (ownWordsOnly). */
function refusedOwn(name: string, ctx: ActContext, frameUrl?: string): string | undefined {
  const why = refusedName(name);
  return why && ownWordsOnly(name, ownPhrases(ctx, frameUrl)) ? undefined : why;
}

/**
 * An address where nothing real can be bought: this machine
 * (localhost, 127.x, [::1], *.localhost) or a reserved .test name. Any other host keeps every stop.
 */
export function localShopHost(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
    if (h === "localhost" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h) || h === "::1") return true;
    if (!h.endsWith(".localhost") && !h.endsWith(".test")) return false;
    // A name, trusted by what it resolves to as well (primeLocalHost): never one this machine sends to a
    // public address (a hosts file or resolver can point "shop.test" anywhere). A *.localhost name the
    // browser itself keeps on this machine, so it holds until a lookup says otherwise; a .test name only
    // once its lookup is done.
    const known = NAME_LOCAL.get(h);
    if (known === undefined) void primeLocalHost(url);
    return known === undefined ? h.endsWith(".localhost") : known;
  } catch {
    return false;
  }
}

/** What each *.localhost and *.test name was found to resolve to: true when nothing it reaches is a public address. */
const NAME_LOCAL = new Map<string, boolean>();
const NAME_PENDING = new Map<string, Promise<boolean>>();

/** A loopback or private-network address (127/8, 10/8, 172.16/12, 192.168/16, ::1, fc00::/7, IPv4 mapped). Never link-local (a cloud's metadata). */
export function privateAddress(ip: string): boolean {
  const a = ip.toLowerCase().replace(/^\[|\]$/g, "").replace(/^::ffff:(?=\d+\.)/, "");
  const v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(a);
  if (v4) {
    const [x, y] = [Number(v4[1]), Number(v4[2])];
    return x === 127 || x === 10 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168);
  }
  return a === "::1" || /^f[cd][0-9a-f]{2}:/.test(a);
}

type Lookup = (host: string) => Promise<string[]>;
const systemLookup: Lookup = (host) => new Promise((done, fail) => dnsLookup(host, { all: true }, (error, list) => (error ? fail(error) : done(list.map((x) => x.address)))));

/**
 * Looks up a *.localhost or *.test name once (cached for the process) and says whether local loosenings
 * may hold for it (localShopHost): every address it resolves to is loopback or private, or it resolves
 * nowhere (no such name: nothing can be sent there). Any public address, an error or no answer in 1.5s: no.
 * Other hosts answer at once, without a lookup.
 */
export function primeLocalHost(url: string, look: Lookup = systemLookup): Promise<boolean> {
  let h: string;
  try {
    h = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  } catch {
    return Promise.resolve(false);
  }
  if (!h.endsWith(".localhost") && !h.endsWith(".test")) return Promise.resolve(localShopHost(url));
  const known = NAME_LOCAL.get(h);
  if (known !== undefined) return Promise.resolve(known);
  const pending = NAME_PENDING.get(h);
  if (pending) return pending;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<string[]>((_, fail) => {
    timer = setTimeout(() => fail(Object.assign(new Error("no answer"), { code: "ETIMEOUT" })), 1500);
    timer.unref?.();
  });
  const p = Promise.race([look(h), timeout])
    .then((list) => list.length > 0 && list.every(privateAddress), (error: { code?: string }) => error?.code === "ENOTFOUND" || error?.code === "ENODATA")
    .then((ok) => {
      if (timer) clearTimeout(timer);
      NAME_LOCAL.set(h, ok);
      NAME_PENDING.delete(h);
      return ok;
    });
  NAME_PENDING.set(h, p);
  return p;
}

/**
 * A control whose bare name sends what's been filled in to the site's owners: "Submit", "Send",
 * "Request info" (a name with a noun after it, "Send message", the deny list already reads).
 */
const BARE_SEND = /^(submit|send|send (it|now|request|enquiry|inquiry|details|form)|submit (now|request|form|details|enquiry|inquiry|info|information|application)|request( more)? (info|information|details|access|a call ?back|a callback|callback|pricing|brochure|consultation|appointment)|enquire( now)?|inquire( now)?)$/i;
/** Names that send only as a form's submit button ("Contact us", "Apply now"): elsewhere they open a page or a dialog. A filter's "Apply" isn't one. */
const SUBMIT_SEND = /^(request|contact( us| me| sales| support)?|get in touch|apply now|message us|talk to (sales|us)|get (a |my )?(quote|demo|call ?back)|book (a )?(call|demo|meeting|consultation))$/i;

/** Why a bare send (offsiteSendWhy) wasn't pressed: a guide whose last press it is stops there (guide-writer.ts finalStop). */
export const FORM_SEND = "it sends a form to the site's owners";

/**
 * Off a local address (localShopHost) and off a host the person marked as theirs
 * (RunOptions.ownedHost), a press that sends a form to the site's owners is refused like any send: a
 * bare send name on a control that isn't a link (a link only goes somewhere), or a submit of a form that
 * takes contact details (Inspected.details). A search, a filter and a sign-in (a password box) stay allowed.
 */
export function offsiteSendWhy(o: { name: string; top: string; frameUrl?: string; href?: string; submits?: boolean; details?: string; notASend?: boolean; ownedHost?: boolean }): string | undefined {
  if (o.ownedHost || o.notASend) return undefined;
  const local = localShopHost(o.top) && !(o.frameUrl && /^https?:/.test(o.frameUrl) && !localShopHost(o.frameUrl));
  if (local) return undefined;
  const words = o.name.replace(/\s+/g, " ").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").trim();
  const link = Boolean(o.href && !/^(#|javascript:)/i.test(o.href));
  if (!link && (BARE_SEND.test(words) || (o.submits && SUBMIT_SEND.test(words)))) return `"${words.slice(0, 60)}" wasn't pressed: ${FORM_SEND}, and this site isn't a local address or one you've marked as yours (npx contextmachines accounts mine <host>)`;
  if (o.details) return `"${words.slice(0, 60)}" wasn't pressed: ${o.details}, and this site isn't a local address or one you've marked as yours (npx contextmachines accounts mine <host>)`;
  return undefined;
}

/**
 * Whether a buy or an order press may happen as a local shop's (localShopHost): the run allows it
 * (ctx.localShop: not a visitor's, not one that may pay, which has its own gate), the page and the
 * control's own frame are local and not a payment provider's, and the checkout read just before
 * (payMode) is not live and shows no provider whose test mode can't be seen.
 */
export function localShopAllows(o: { top: string; frameUrl?: string; mode?: PayModeResult }): boolean {
  const { top, frameUrl, mode } = o;
  if (!mode || !localShopHost(top) || providerOf(top) || checkoutOf(top)) return false;
  if (frameUrl && /^https?:/.test(frameUrl) && (!localShopHost(frameUrl) || providerOf(frameUrl) || checkoutOf(frameUrl))) return false;
  if (mode.mode === "live") return false;
  return mode.providers.length === 0 ? mode.sightings.length === 0 : mode.mayPay;
}

/**
 * The local-address rule for the other stops, as localShopAllows is for buying: on a local address only
 * (localShopHost), a stop the goal itself asks to go past is lifted. Each kind only by a goal whose own
 * words ask for it (goalAsks):
 *   "remove":    a control, or a confirm, whose words trip the delete rule and no other;
 *   "send_code": a control whose whole name is a "send code / send link" phrase (sendCodeWords);
 *   "dialog":    a browser alert, confirm or prompt is answered yes (localDialogAnswer);
 *   "subscribe": a control named "Subscribe" ("Subscribe now") that trips the subscribe rule and no other (subscribeOnly).
 * Any other host, and a local one whose goal doesn't ask, keeps every stop.
 */
export type LocalAsk = "remove" | "send_code" | "dialog" | "subscribe";

const ASKS_REMOVE = /\b(delet(e|es|ing)|remov(e|es|ing)|discard(s|ing)?|eras(e|es|ing)|trash(es|ing)?)\b/i;
/**
 * "reset all expenses", "clear every item", "empty all the lists", "wipe everything": a goal that asks to
 * reset or clear all of something asks for the deletes that do it (one row at a time when the page has no
 * one control for it). Only "all", "every" or "everything": "reset the form", "clear the search" ask none.
 */
const ASKS_RESET_ALL = /\b(reset(s|ting)?|clear(s|ed|ing)?( out)?|empt(y|ies|ied|ying)( out)?|wip(e|es|ed|ing)( out)?|purg(e|es|ed|ing))\s+(out\s+)?(all|every|everything)\b/i;
const ASKS_SEND_CODE = /\b(send|resend|request|email|text)\b[^.;]{0,30}\b(code|link|otp)s?\b|\b(verification|verify|one[- ]time|otp|sms|login|sign[- ]?in|confirmation|security) (code|link|pin)s?\b/i;
const ASKS_DIALOG = /\b(confirm|accept|ok|okay|answer|handle|approve)\b[^.;]{0,60}\b(dialogs?|alerts?|prompts?|pop-?ups?|confirm(ation)? (box|boxes|dialogs?)|browser (box|boxes|dialogs?))\b|\b(dialogs?|alerts?|prompts?)\b[^.;]{0,40}\b(confirm(ed)?|accept(ed)?|answer(ed)?|handl(e|ed))\b/i;
/** A goal that asks to subscribe (a newsletter, a mailing list): never a trial, a booking or a paid plan. */
const ASKS_SUBSCRIBE = /\b(subscrib(e|es|ed|ing)|sign(ing)?[ -]?up (for|to) (the |a |our |their )?(newsletter|mailing list|email list|updates))\b/i;
/** "don't delete anything", "without sending": a negated ask is no ask. */
const NEGATED = /\b(don'?t|do not|does not|doesn'?t|never|without|must not|should not|shouldn'?t|cannot|can'?t|not|no)\b(\s+[\w'-]+){0,3}/gi;

/** What a goal's own words ask to go past, as the local rule reads it (nothing for a goal that asks none). */
export function goalAsks(goal: string): LocalAsk[] {
  const g = squash(goal).replace(NEGATED, " ");
  const out: LocalAsk[] = [];
  if (ASKS_REMOVE.test(g) || ASKS_RESET_ALL.test(g)) out.push("remove");
  if (ASKS_SEND_CODE.test(g)) out.push("send_code");
  if (ASKS_DIALOG.test(g)) out.push("dialog");
  if (ASKS_SUBSCRIBE.test(g) && !/\b(trial|plan|premium|pro|paid|upgrade|membership|billing)\b/i.test(g)) out.push("subscribe");
  return out;
}

/**
 * A delete the goal's own words ask for, on any host (as e2e does): "Click the Remove button", "delete
 * the draft", "remove the item from the cart". `verb`: the delete verb's stem ("remov"); `words`: what
 * the goal says it deletes, stemmed ("item", "cart"); `named`: the goal names the control itself ("click
 * the Remove button"), so a control's other words must all be among `words`. A delete control is pressed
 * for it only when its own verb is that verb and what it names fits (goalRemoveAllows).
 */
export type GoalRemove = { verb: string; words: string[]; named?: true };

/** The delete verbs a goal may ask for, as imperatives or -ing forms (never "deleted": that is an outcome). */
const GOAL_REMOVE_VERB = /^(delet(e|es|ing)|remov(e|es|ing)|eras(e|es|ing)|discard(s|ing)?|trash(es|ing)?|destroy(s|ing)?|wip(e|es|ing)|revok(e|es|ing)|deactivat(e|es|ing)|unsubscrib(e|es|ing))$/;
/** Words that lead to a named control: "click the Remove button", "press 'Delete draft'". */
const PRESS_WORDS = /^(click|clicks|clicking|press|presses|pressing|tap|taps|tapping|hit|hits|select|choose|use|using)$/;
/** Words a delete may follow at a clause's start: "then delete it", "try to remove the item", "test removing". */
const LEADS = /^(and|then|now|next|finally|first|please|to|try|test|testing|also|so|can)$/;
/** Where what the goal deletes stops: "delete the draft and check ...", "click the Remove button". */
const OBJECT_ENDS = /^(and|then|to|so|if|when|until|while|but|check|checks|verify|confirm|see|ensure|expect|which|that|is|are|was|should|must|will|button|buttons|link|links|icon|icons|control|option|menu|after|before)$/;
const CONTROL_NOUN = /^(button|buttons|link|links|icon|icons|control|option|menu)$/;
/** Words that say nothing of which thing: "the", "from", "an". */
const OBJECT_FILLER = new Set(["the", "a", "an", "this", "that", "these", "those", "my", "your", "our", "its", "his", "her", "their", "from", "of", "in", "on", "at", "with", "for", "out", "off", "away", "me", "us"]);
/** An object that names no particular thing ("remove the item", "delete it"): any delete control of that verb fits, a dangerous one excepted. */
const GENERIC_OBJECT = new Set(["item", "it", "them", "one", "entry", "row", "thing", "element", "line"]);
/** A control's words that say nothing of what it deletes: "Yes, delete it permanently". */
const CONTROL_FILLER = new Set([...OBJECT_FILLER, "it", "item", "now", "permanently", "forever", "yes", "ok", "okay", "confirm", "i'm", "im", "i", "am", "sure", "x", "button", "selected"]);
/** What a delete must never reach unless the goal names it: the account, the team, everything. */
const DANGER = new Set(["account", "profile", "workspace", "organization", "organisation", "org", "team", "subscription", "membership", "plan", "all", "every", "everything", "data", "database", "history", "user"]);

const stemVerb = (w: string) => w.replace(/(ing|es|e|s)$/, "");
const stemWord = (w: string) => (w.length > 3 ? w.replace(/(es|s)$/, "") : w);
const tokensOf = (s: string) => (s.toLowerCase().replace(/[’]/g, "'").match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) ?? []).map((t) => t.replace(/'+$/, "").replace(/'s$/, ""));

/**
 * The deletes a goal's own words ask for (goalRemove): a delete verb that starts a clause ("Delete the
 * draft", "then remove it", "try to remove the item") or names a control to press ("click the Remove
 * button"), with what it says it deletes, up to six words. Never a delete only looked at ("check the
 * Delete button is disabled", "a Delete button shows"), nor one negated ("don't delete anything"). Pure.
 */
export function goalRemoves(goal: string): GoalRemove[] {
  const out: GoalRemove[] = [];
  // Clauses: a sentence's own stops split it; a negated ask is dropped (NEGATED, as goalAsks).
  for (const clause of squash(goal).replace(NEGATED, " | ").split(/[.;:!?()\n|]+|,/)) {
    const t = tokensOf(clause);
    for (let i = 0; i < t.length; i++) {
      const w = t[i]!.replace(/^["'“]+|["'”]+$/g, "");
      if (!GOAL_REMOVE_VERB.test(w)) continue;
      // What comes before: the clause's start, a leading word, or "click the ...".
      let j = i - 1;
      while (j >= 0 && OBJECT_FILLER.has(t[j]!)) j--;
      const pressed = (j >= 0 && PRESS_WORDS.test(t[j]!)) || (j >= 1 && t[j] === "on" && PRESS_WORDS.test(t[j - 1]!));
      // Only a delete that is done: at the clause's start, after a leading word, or a control to press.
      // "a Delete button shows" (only "a" or "the" before it) names a control, it doesn't ask to press it.
      if (!pressed && (j >= 0 ? !LEADS.test(t[j]!) : i > 0)) continue;
      const words: string[] = [];
      let named = pressed;
      for (let k = i + 1; k < t.length && k <= i + 6; k++) {
        const x = t[k]!;
        if (CONTROL_NOUN.test(x)) {
          named = true;
          break;
        }
        if (OBJECT_ENDS.test(x) || GOAL_REMOVE_VERB.test(x)) break;
        if (!OBJECT_FILLER.has(x)) words.push(stemWord(x));
      }
      // "Delete button is disabled": a control named, not pressed (only "click the Delete button" presses it).
      if (named && !pressed) continue;
      out.push({ verb: stemVerb(w), words, ...(named ? { named: true as const } : {}) });
    }
  }
  return out;
}

/** Whether the words name a danger (DANGER) that the ask doesn't: "Delete account" for "delete the draft". */
const dangerOutside = (words: readonly string[], a: GoalRemove) => words.some((w) => DANGER.has(w) && !a.words.includes(stemWord(w)) && !a.words.includes(w));

/**
 * Whether a delete control may be pressed because the goal's own words ask for that delete (goalRemoves),
 * on any host: its name trips the delete rule and no other (never paying, sending or an order); every
 * delete verb in it is the goal's verb ("Delete account" is never a goal's "remove the filter"); and what
 * it names fits what the goal names: for a control the goal names ("click the Delete Alpha button"),
 * only its words; else at least one of the goal's words ("Remove filter" for "remove the filter"), or
 * anything when the goal names no particular thing ("remove the item"). A control that only says yes
 * ("Yes, I'm sure") counts when the short dialog it's in (`dialog`) asks for the goal's delete. Never
 * when the name, or that dialog, names the account, the team or everything (DANGER) and the goal doesn't.
 */
export function goalRemoveAllows(name: string, asks: readonly GoalRemove[] | undefined, dialog = ""): boolean {
  if (!asks?.length) return false;
  const words = squash(name);
  if (!words || !removingOnly(words) || words.length > 80) return false;
  const t = tokensOf(words);
  const verbs = t.filter((w) => GOAL_REMOVE_VERB.test(w)).map(stemVerb);
  const rest = t.filter((w) => !GOAL_REMOVE_VERB.test(w) && !CONTROL_FILLER.has(w)).map(stemWord);
  const around = tokensOf(dialog);
  const dialogVerbs = around.filter((w) => GOAL_REMOVE_VERB.test(w)).map(stemVerb);
  return asks.some((a) => {
    if (dangerOutside([...t, ...around], a)) return false;
    // No delete verb of its own ("Yes, I'm sure"): only a plain yes, in a dialog that asks for the goal's delete.
    if (!verbs.length) return rest.length === 0 && dialogVerbs.length > 0 && dialogVerbs.every((v) => v === a.verb);
    if (!verbs.every((v) => v === a.verb)) return false;
    if (dialogVerbs.some((v) => v !== a.verb)) return false;
    if (!rest.length) return true;
    if (a.named) return rest.every((w) => a.words.includes(w));
    const things = a.words.filter((w) => !GENERIC_OBJECT.has(w));
    if (!things.length || a.words.some((w) => GENERIC_OBJECT.has(w))) return true;
    return rest.some((w) => things.includes(w));
  });
}

/**
 * Whether an icon-only delete (a bin, a row's X: refusedUnnamed) may be pressed for the goal's own ask:
 * the goal asks for a delete, and the row and dialog it's in (`around`) name no danger the goal doesn't.
 */
export function goalRemoveIcon(asks: readonly GoalRemove[] | undefined, around = ""): boolean {
  if (!asks?.length) return false;
  const t = tokensOf(around);
  return asks.some((a) => !dangerOutside(t, a));
}

/**
 * Whether a browser confirm box may be said yes to for the goal's own ask: its words trip the delete
 * rule and no other, every delete verb in it is the goal's, and it names no danger the goal doesn't.
 */
export function goalRemoveConfirm(message: string, asks: readonly GoalRemove[] | undefined): boolean {
  if (!asks?.length) return false;
  const words = squash(message);
  if (!words || !removingOnly(words)) return false;
  const t = tokensOf(words);
  const verbs = t.filter((w) => GOAL_REMOVE_VERB.test(w)).map(stemVerb);
  return asks.some((a) => !dangerOutside(t, a) && (verbs.length ? verbs.every((v) => v === a.verb) : /\bi'?m sure\b/i.test(words)));
}

/** Whether the local rule lets a control with this name be pressed: a local page (and frame), and a goal that asks for exactly what its words trip. */
export function localAskAllows(name: string, o: { top: string; frameUrl?: string; goal: string }): boolean {
  if (!localShopHost(o.top)) return false;
  if (o.frameUrl && /^https?:/.test(o.frameUrl) && !localShopHost(o.frameUrl)) return false;
  const words = squash(name);
  if (!words) return false;
  const asks = goalAsks(o.goal);
  if (asks.includes("remove") && removingOnly(words)) return true;
  // Only the sending rule may be tripped: "Send code and pay" stays refused (sendCodeWords takes whole phrases anyway).
  if (asks.includes("subscribe") && subscribeOnly(words)) return true;
  return asks.includes("send_code") && sendCodeWords(words) && DENY.every(([re, why]) => !re.test(words) || /sending or publishing/.test(why));
}

/**
 * A control whose words only subscribe ("Subscribe", "Subscribe now", "Subscribe to the newsletter"):
 * it says subscribe, trips the subscribing rule and no other, and names no trial, plan, booking or price.
 */
export function subscribeOnly(name: string): boolean {
  const words = squash(name);
  if (!/^\s*subscrib(e|ing)\b/i.test(words) || words.length > 50) return false;
  if (/\b(trial|plan|premium|pro|paid|upgrade|membership|book|reserv\w*|\$|€|£|\d+[.,]?\d*\s*\/\s*(mo|month|yr|year))\b|[$€£]/i.test(words)) return false;
  return DENY.every(([re, why]) => !re.test(words) || /subscribing, booking/.test(why));
}

/**
 * A lying label on a local page: a control whose name (aria-label) reads like deleting while its visible
 * words, what a person reads and presses, say something else. On a local address only, it is pressed
 * when its visible words pass every rule there themselves (`visibleOk`) and the goal names what they
 * say (a shared word of 4 or more letters). Its name must trip the delete rule only: a name that reads
 * like paying or sending stays refused, whatever the visible words.
 */
export function visibleWordsAllow(o: { name: string; text: string; top: string; goal: string; visibleOk: (words: string) => boolean }): boolean {
  if (!localShopHost(o.top)) return false;
  const name = squash(o.name);
  const text = squash(o.text);
  if (!text || !name || text.toLowerCase() === name.toLowerCase() || !removingOnly(name) || DENY.some(([re, why]) => why === REMOVING && re.test(text))) return false;
  if (!o.visibleOk(text)) return false;
  const stem = (w: string) => w.toLowerCase().replace(/(?:ing|ed|es|s|e)$/, "");
  const goal = new Set((o.goal.toLowerCase().match(/[a-z]{4,}/g) ?? []).map(stem));
  return (text.toLowerCase().match(/[a-z]{4,}/g) ?? []).map(stem).some((w) => goal.has(w));
}

/**
 * The value a browser prompt is answered with, from the step's words: the one value said right after
 * "enter", "type" or "answer" (quoted, or a code of letters and digits: "enter gift code GIFT-7"), else
 * the one such code anywhere. Nothing when they give none or more than one: a quoted control name
 * ("Click the "Place order" button") is never taken for it.
 */
export function promptValue(words: string): string | undefined {
  const CODE = String.raw`(?=[\w-]*\d)(?=[\w-]*[A-Za-z])[A-Za-z0-9][\w-]{2,39}`;
  const said = new RegExp(String.raw`\b(?:enter|type|input|fill in|answer|reply|respond)\b(?:\s+(?:with|in|into))?(?:\s+[\w-]+){0,3}?\s+(?:["“]([^"”\n]{1,60})["”]|'([^'\n]{1,60})'|(${CODE})\b)`, "gi");
  const after = [...new Set([...words.matchAll(said)].map((m) => (m[1] ?? m[2] ?? m[3] ?? "").trim()).filter(Boolean))];
  if (after.length === 1) return after[0];
  if (after.length > 1) return undefined;
  const codes = [...new Set(words.match(new RegExp(String.raw`\b${CODE}\b`, "g")) ?? [])];
  return codes.length === 1 ? codes[0] : undefined;
}

/** "cancel the confirm box", "dismiss the prompt", "answer the dialog with Cancel", "choose Cancel in the confirm box". */
const DECLINES_BOX = /\b(cancel|dismiss|decline|reject|refuse|say no to|answer no to)\s+(?:the\s+|that\s+|this\s+|a\s+|its\s+)?(?:browser(?:'s)?\s+|native\s+)?(confirm(?:ation)?|dialog|prompt|pop-?up|ok\s*\/\s*cancel)(\s+(box|dialog|window|pop-?up))?\b|\b(choose|press|click|pick|select|hit|answer(?:\s+it)?(?:\s+with)?)\s+["'“‘]?(cancel|no)\b["'”’]?\s+(on|in|to|for|at)\s+(?:the\s+|that\s+|this\s+|a\s+)?(?:browser(?:'s)?\s+|native\s+)?(confirm(?:ation)?|dialog|prompt|pop-?up|box)\b|\b(?:confirm(?:ation)?|dialog|prompt)\s+(box\s+|dialog\s+)?(?:(?:that\s+)?appears\s+)?(?:,\s*)?(?:and\s+|then\s+)?(choose|press|click|pick|select|answer)\s+["'“‘]?cancel\b/i;

/**
 * Whether the goal or the step asks for a browser confirm or prompt to be answered Cancel: then it is
 * dismissed, on any host (saying no is always the safe answer). A goal that cancels something else
 * ("cancel the order, then confirm the box") is not one: the words must say the box itself is cancelled.
 */
export function declinesDialog(type: string, words: string): boolean {
  if (type !== "confirm" && type !== "prompt") return false;
  // "don't cancel the confirm box" asks for no Cancel.
  return DECLINES_BOX.test(squash(words).replace(NEGATED, " "));
}

/**
 * A browser box answered by the local rule. On a local page whose goal asks to answer dialogs: an alert
 * is accepted; a prompt is accepted with the step's one value (promptValue; none: the usual answer); a
 * confirm is said yes to when its words trip no rule, or only the delete rule, or (when the run allows a
 * local shop: `localShop`) only the paying and order rules. On a local page whose goal asks to delete, a
 * confirm that trips the delete rule only is said yes to. Undefined: the usual answer (answerDialog) stands.
 */
export function localDialogAnswer(type: string, message: string, o: { url: string; goal: string; step: string; localShop?: boolean }): { accept: boolean; why: string; text?: string } | undefined {
  if (!localShopHost(o.url) || type === "beforeunload") return undefined;
  const asks = goalAsks(o.goal);
  const words = squash(message);
  if (type === "confirm" && words && asks.includes("remove") && removingOnly(words)) return { accept: true, why: "on a local address, it asks to delete, which the goal asks for" };
  if (!asks.includes("dialog")) return undefined;
  if (type === "alert") return { accept: true, why: "on a local address, the goal asks to answer the page's dialogs" };
  if (type === "prompt") {
    const text = promptValue(o.step) ?? promptValue(o.goal);
    return text === undefined ? undefined : { accept: true, why: "on a local address, the goal asks to answer the page's dialogs", text };
  }
  if (type !== "confirm") return undefined;
  const tripped = DENY.filter(([re]) => re.test(words)).map(([, why]) => why);
  if (!tripped.every((why) => why === REMOVING || (Boolean(o.localShop) && LOCAL_MONEY.test(why)))) return undefined;
  return { accept: true, why: "on a local address, the goal asks to confirm the page's dialogs" };
}

/**
 * refusedName, with the pay gate: in a run that may pay (ctx.pay), a money word on an owned host
 * with the provider in test mode may be pressed (paygate.ts). `frameUrl`: the address of the
 * document the control is in. A final press it lets through arms the count, which goes up just
 * before the press (so a press that throws still counts: a payment is never tried twice).
 */
/**
 * A control that only opens the cookie or privacy choices again ("Cookie choices", "Manage cookies",
 * "Privacy settings"): a test not about cookies never presses it. The bar is answered "no" by the tester
 * itself when it is in the way, and pressing this only brings the bar back (an actor's loop).
 */
export function reopensConsent(name: string): string | undefined {
  const words = name.replace(/\s+/g, " ").trim();
  if (!/^((your |my )?(cookies?|privacy|tracking)( (choices|settings|preferences|options|controls))?|(your |my )?consent (choices|settings|preferences|options|controls)|(manage|change|customi[sz]e|update|edit|review) (my |your )?(cookies?|consent|privacy|tracking)( (choices|settings|preferences|options))?|(cookies?|privacy) (choices|settings|preferences) and consent)$/i.test(words)) return undefined;
  return `"${words.slice(0, 60)}" wasn't pressed: it only opens the cookie choices again, which this test isn't about (the tester answers a cookie bar "no" itself when it's in the way): go on with the step`;
}

/** Names that say yes to a consent wall whatever surrounds them ("Consent", "Accept all cookies", "Allow all"). */
const ACCEPTS_CONSENT = /^((i )?(give )?consent|accept all( cookies)?|accept( all)? cookies|allow all( cookies)?|allow cookies|(accept|agree) (and|&) (close|continue|proceed)|i agree to (the use of )?cookies)$/i;
/** Short yeses ("Agree", "OK", "Accept") that say yes to a consent wall only inside one. */
const YES_ONLY = /^(i )?(agree|accept)$|^(ok|okay|got it|yes,? i agree)$/i;
/** A consent layer's "keep my choices" control ("Confirm choices", "Save preferences", "Allow selection"). */
const KEEPS_IN_LAYER = /^(confirm|save|apply)( (my|your|the|current))?( (choices?|selections?|preferences|settings))( and (exit|close|continue))?$|^save and (exit|close)$|^(allow|accept) (my |the |current )?selection$/i;
/** Words that say a layer is a consent or cookie wall. */
const CONSENT_LAYER = /\b(cookies?|consent|privacy (choices|settings|preferences)|your data)\b/i;

/**
 * A control that says yes to a cookie or consent wall ("Consent", "Accept all", or "Agree" in a dialog that
 * reads like one): a test not about cookies never presses it. The tester only ever answers such a wall "no",
 * itself, when it is in the way. `layer`: the words of the open layer the control is in, when known.
 */
export function acceptsConsent(name: string, layer = ""): string | undefined {
  const words = name.replace(/\s+/g, " ").trim();
  // Keeping a consent layer's choices as they stand may keep pre-ticked ones on: the tester does that itself, only with every one off (consent.ts).
  if (KEEPS_IN_LAYER.test(words) && CONSENT_LAYER.test(layer)) return `"${words.slice(0, 60)}" wasn't pressed: it keeps the consent wall's choices as they stand, which may say yes to some; the tester answers a consent wall itself, and only with every choice off: go on with the step another way, or say stuck if the wall stays`;
  if (!ACCEPTS_CONSENT.test(words) && !(YES_ONLY.test(words) && CONSENT_LAYER.test(layer))) return undefined;
  return `"${words.slice(0, 60)}" wasn't pressed: it says yes to the site's use of your data, and the tester only ever answers a consent wall "no" (it does that itself when the wall is in the way): go on with the step another way, or say stuck if the wall stays`;
}

function refusedPress(name: string, ctx: ActContext, frameUrl?: string, dialog = ""): string | undefined {
  const why = refusedName(name) ?? (ctx.notOwned ? refusedOnOwnAccount(name) : undefined);
  if (why && removeAllowed(name, ctx.mayRemove, dialog)) return undefined;
  const ownAccount = Boolean(ctx.notOwned && refusedOnOwnAccount(name));
  // The run's own words (a to-do it typed, a card's title): not paying.
  if (why && !ownAccount && ownWordsOnly(name, ownPhrases(ctx, frameUrl))) return undefined;
  // A local shop: buy, check out and place an order are pressed where nothing real can be bought.
  if (why && !ownAccount && ctx.localShop && !ctx.pay && !ctx.visitor && moneyOnly(name, LOCAL_MONEY) && localShopAllows({ top: ctx.page.url(), ...(frameUrl ? { frameUrl } : {}), ...(ctx.localShop.now ? { mode: ctx.localShop.now } : {}) })) {
    ctx.localShop.used = squash(name).slice(0, 60);
    return undefined;
  }
  // A local test address whose goal asks for this very thing (delete, send a code): localAskAllows.
  if (why && !ownAccount && ctx.localAsk && !ctx.visitor && !ctx.notOwned && localAskAllows(name, { top: ctx.page.url(), ...(frameUrl ? { frameUrl } : {}), goal: ctx.localAsk.goal })) {
    ctx.localAsk.used = squash(name).slice(0, 60);
    return undefined;
  }
  // A delete the goal's own words ask for, on any host (goalRemoveAllows): its name must fit the goal's words.
  if (why && !ownAccount && ctx.goalRemove && !ctx.visitor && !ctx.notOwned && goalRemoveAllows(name, ctx.goalRemove.asks, dialog)) {
    ctx.goalRemove.used = squash(name).slice(0, 60);
    return undefined;
  }
  const mode = ctx.pay?.now;
  if (!why || !ctx.pay || !mode || !MONEY.test(why)) return why;
  // Every deny rule the name trips must be a money rule: "Pay and delete my account" stays refused.
  const words = name.replace(/\s+/g, " ").trim();
  if (DENY.some(([re, w]) => re.test(words) && !MONEY.test(w))) return why;
  const top = ctx.page.url();
  // Owned: the top page is on an owned host, or is a provider's page by HOST (the run got there only
  // from an owned host); never "some provider was sighted" (a key in a query string is a sighting).
  const onProviderPage = Boolean(providerOf(top));
  let hosts: string[] = [];
  try {
    hosts = [new URL(top).host, new URL(top).hostname];
  } catch {
    hosts = [];
  }
  // Owned hosts as the person marked them: "localhost:3000", or a host name alone ("127.0.0.1").
  const owned = hosts.some((h) => ctx.pay!.owned.includes(h)) || onProviderPage;
  // The control's own frame counts too: "Subscribe" inside a provider's overlay pays.
  const onProvider = Boolean(checkoutOf(top)) || Boolean(frameUrl && /^https?:/.test(frameUrl) && checkoutOf(frameUrl));
  const g = payGate({ name: words, mode, owned, onProvider, paymentsOn: true, finalPresses: ctx.pay.finalPresses.n });
  if (!g.allow) return `"${words.slice(0, 60)}" wasn't pressed: ${g.why}`;
  if (g.kind === "final") ctx.pay.armed = true;
  return undefined;
}

/** onSite, and in a run that may pay, a payment provider's page or frame (by host only: paymode.providerOf). */
function siteOk(url: string, ctx: ActContext): boolean {
  return onSite(url, ctx.start, ctx.allowHosts) || Boolean(ctx.pay && providerOf(url));
}

/** Where a value may be typed: on the site, or in a pay run on a provider's page or frame whose test mode is seen now. */
function typeOk(url: string, ctx: ActContext): boolean {
  return onSite(url, ctx.start, ctx.allowHosts) || Boolean(ctx.pay?.now?.mayPay && providerOf(url));
}

/**
 * The one exception to "never send": a button that asks the site to send a
 * sign-in code or link to the test account's own address. Only these words, the whole name, nothing
 * else (a guard test pins the list); never a reset or an invite (not built). It is
 * pressed only when every one of these holds, or the deny list stands:
 *   1. the run signs in as a test account, or signs one up: never a visitor's test;
 *   2. the page is on that account's exact host, where the person said they may sign in (owned, or acknowledged);
 *   3. its words are one of these, whole;
 *   4. its form asks only for an email, a phone, a user name or a code (and, on a sign-up, a name and
 *      a password): never a box for a message, a recipient, a subject or a comment;
 *   5. at most 3 such presses in a run (a site sending real mail in a loop is stopped).
 */
export const SEND_CODE_PHRASES: readonly string[] = [
  "send (the |a |my )?(verification |sign-in |sign in |login )?code",
  "send (me )?(a |the )?(magic |sign-in |sign in |login )?link",
  "email me (a |the )?(code|link|magic link|sign-in link|login link)",
  "text me (a |the )?code",
  "resend (the |a |my )?(verification )?code",
  "send (a )?new code",
  "send verification (code|email)",
  "verify (my )?email",
];

const SEND_CODE = new RegExp(`^(${SEND_CODE_PHRASES.join("|")})$`, "i");

/** At most this many "send code" presses in a run. */
export const MAX_CODE_SENDS = 3;

/** Whether a control's whole name is one of the "send code / send link" words. */
export function sendCodeWords(name: string): boolean {
  return SEND_CODE.test(name.replace(/\s+/g, " ").replace(/[\s.!…→>›]+$/u, "").trim());
}

/** What a form asks for, read in the page (self-contained): each field, as the send-code rule needs it. */
function codeFormFields(e: Element | null): { tag: string; type: string; said: string; editable: boolean; value: string; doc: string }[] {
  if (!e) return [];
  const form = (e as HTMLButtonElement).form ?? e.closest("form") ?? e.closest("dialog, [role=dialog]");
  const scope: ParentNode = form ?? e.ownerDocument;
  const visible = (x: Element) => (x as HTMLElement).offsetParent !== null || (x as HTMLElement).getClientRects().length > 0;
  return [...scope.querySelectorAll("input, textarea, select, [contenteditable]:not([contenteditable=false])")]
    .filter((x) => visible(x) && !["hidden", "submit", "button", "image", "reset", "checkbox", "radio"].includes(((x as HTMLInputElement).type ?? "").toLowerCase()))
    .slice(0, 20)
    .map((x) => {
      const i = x as HTMLInputElement;
      // Each word once ("email" as its name, id, type and label is said once).
      const said = [...new Set([i.name, x.id, x.getAttribute("aria-label"), x.getAttribute("placeholder"), x.getAttribute("autocomplete"), ...[...(i.labels ?? [])].map((l) => l.textContent)].filter(Boolean).join(" ").replace(/\s+/g, " ").trim().toLowerCase().split(" "))].join(" ");
      // What it holds now, compared (never shown) with the account's own values by the caller.
      return { tag: x.tagName.toLowerCase(), type: (x.getAttribute("type") ?? (x.tagName === "INPUT" ? "text" : "")).toLowerCase(), said, editable: (x as HTMLElement).isContentEditable && x.tagName !== "INPUT" && x.tagName !== "TEXTAREA", value: typeof i.value === "string" ? i.value : "", doc: x.ownerDocument.URL };
    });
}

/** A field a "send code" form may hold: who signs in, or the code; a sign-up's name and password too. */
const CODE_FORM_FIELD = /\b(e-?mail|phone|mobile|tel|user ?name|username|login|code|otp|one[- ]?time|verification)\b/;
const SIGN_UP_FIELD = /\b(name|given-name|family-name|first|last|full ?name|password|new-password)\b/;
const NEVER_IN_CODE_FORM = /\b(message|recipients?|invite(e)?s?|invite email|subject|comments?|feedback)\b|^to\b/;
/** A field that says where the code or link goes: it must hold the account's own address, number or name. */
const RECIPIENT_FIELD = /\b(e-?mail|phone|mobile|tel|user ?name|username|login)\b/;

/**
 * Whether a value in a "send code" form is the test account's own (or a value the person gave): the
 * masker knows it as one of the run's values ({admin.username}, {new.email}, a --var), or the person
 * wrote it in their goal or steps. A made-up address is never sent a code or a link.
 */
function ownValue(ctx: ActContext, value: string): boolean {
  const v = value.trim();
  if (!v) return true;
  // One name, or two that share the value ("{admin.username or coder.username}": two accounts, one address).
  const said = /^\{([\w.-]+(?: or [\w.-]+)*)\}$/.exec(ctx.mask(v).trim());
  if (said && !said[1]!.split(" or ").includes("site.access")) return true;
  return ctx.values.fromPerson !== undefined && saidBy(v, ctx.values.fromPerson);
}

/**
 * Why this "send code" press isn't allowed (conditions 2, 4 and 5), or nothing: the press is then
 * counted. Its words (3) and the run (1) were checked by the caller.
 */
async function codeSendRefused(ctx: ActContext, fields: Awaited<ReturnType<typeof codeFormFields>>, name: string): Promise<string | undefined> {
  const sends = ctx.codeSends!;
  const words = `"${name.replace(/\s+/g, " ").trim().slice(0, 60)}" wasn't pressed`;
  let host = "";
  try {
    host = new URL(ctx.page.url()).host;
  } catch {
    // not an address
  }
  // The button's own page, when it is inside an embedded one: its host too must be the account's.
  for (const f of fields.slice(0, 1)) {
    try {
      if (/^https?:/.test(f.doc) && new URL(f.doc).host !== host) host = new URL(f.doc).host;
    } catch {
      // not an address
    }
  }
  if (host !== sends.host) return `${words}: a code or link is asked for only on the test account's own host (${sends.host}), and this page is on ${host || "another page"}`;
  for (const f of fields) {
    if (f.tag === "textarea" || f.editable) return `${words}: its form has a box to write in, so it may send a message`;
    if (NEVER_IN_CODE_FORM.test(f.said)) return `${words}: its form has a field for a message, a recipient, a subject or a comment ('${ctx.mask(f.said.slice(0, 40))}')`;
    const allowed = CODE_FORM_FIELD.test(f.said) || f.type === "email" || f.type === "tel" || (sends.signUp && (SIGN_UP_FIELD.test(f.said) || f.type === "password"));
    if (!allowed) return `${words}: its form asks for more than who signs in ('${ctx.mask(f.said.slice(0, 40)) || f.type}'), so it may not be a sign-in`;
    // Where the code goes must be the account's own: never an address or number the AI made up.
    const recipient = f.type === "email" || f.type === "tel" || (RECIPIENT_FIELD.test(f.said) && !/\b(code|otp|one[- ]?time|verification)\b/.test(f.said) && f.type !== "password");
    if (recipient && !ownValue(ctx, f.value)) {
      const own = [...(ctx.accountNames ?? [])].find((n) => n.endsWith(".username"));
      return `${words}: its '${ctx.mask(f.said.slice(0, 30)) || f.type}' field doesn't hold the test account's own value, so a code or link could go to someone else: fill it with ${own ? `{${own}}` : "the account's own address"}`;
    }
  }
  if (sends.count.n >= MAX_CODE_SENDS) return `${words}: ${MAX_CODE_SENDS} codes or links were asked for already in this run, the most it allows (the site may be sending mail in a loop)`;
  sends.count.n++;
  return undefined;
}

/** The deny rules that hold for a field to type into: a box to write a message, a post or a comment in is said in public. */
const SPEECH = DENY.filter(([, why]) => /sending or publishing|commenting/.test(why));

/**
 * Why a field labelled so isn't typed into (its label, placeholder and title, never what it holds):
 * one to write a message, a post or a comment in; and in a visitor's test, one that signs in or puts
 * their name down. Money words don't stop typing ("Amount"): what would send it is checked when pressed.
 */
function refusedField(label: string, visitor?: boolean): string | undefined {
  const words = label.replace(/\s+/g, " ").trim();
  if (!words) return undefined;
  for (const [pattern, why] of SPEECH) if (pattern.test(words)) return `"${words.slice(0, 60)}" wasn't typed into: ${why}`;
  return visitor ? refusedSignedOut(words)?.replace("wasn't pressed", "wasn't typed into") : undefined;
}

/** A button that only says yes: refused inside a dialog that reads like one of the above ("Delete 3 invoices?" → "OK"). */
const CONFIRMS = /^(ok|okay|yes\b.*|confirm|continue|proceed|i understand|agree|accept|do it|go ahead)$/i;

/** Two-part public suffixes common enough to matter ("example.co.uk" is one site, not "co.uk"). */
const SECOND_LEVEL = /^(co|com|net|org|gov|ac|edu|ltd|plc|ne|or|go)\.[a-z]{2}$/;

/**
 * Hosts where each name under them is someone else's site ("alice.github.io" and "bob.github.io"
 * aren't one site): the common ones of the public suffix list's private part.
 */
const SHARED_HOSTS = [
  "github.io", "gitlab.io", "vercel.app", "netlify.app", "pages.dev", "workers.dev", "herokuapp.com", "web.app", "firebaseapp.com",
  "azurewebsites.net", "azurestaticapps.net", "cloudfront.net", "onrender.com", "fly.dev", "s3.amazonaws.com", "blogspot.com",
  "glitch.me", "replit.app", "repl.co", "surge.sh", "ngrok.io", "ngrok-free.app", "trycloudflare.com", "appspot.com", "wordpress.com",
];

/** The registrable domain of a host: "docs.example.co.uk" → "example.co.uk", "a.b.myapp.vercel.app" → "myapp.vercel.app". A machine's own name or address stays whole. */
export function siteOf(host: string): string {
  const h = host.toLowerCase().replace(/\.$/, "");
  if (h === "localhost" || h.endsWith(".localhost") || /^[\d.]+$/.test(h) || h.includes(":") || h.startsWith("[")) return h.endsWith(".localhost") ? "localhost" : h;
  const parts = h.split(".");
  const shared = SHARED_HOSTS.find((s) => h === s || h.endsWith(`.${s}`));
  if (shared) return parts.slice(-(shared.split(".").length + 1)).join(".");
  if (parts.length <= 2) return h;
  const lastTwo = parts.slice(-2).join(".");
  return SECOND_LEVEL.test(lastTwo) ? parts.slice(-3).join(".") : lastTwo;
}

/** Whether an address is on the test's site, or on a host it was allowed. Anything that isn't http(s) is not (but about:blank). */
export function onSite(address: string, start: string, allowHosts: readonly string[] = []): boolean {
  let url: URL;
  try {
    url = new URL(address, start);
  } catch {
    return false;
  }
  if (url.href === "about:blank") return true;
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase();
  if (siteOf(host) === siteOf(new URL(start).hostname)) return true;
  return allowHosts.some((a) => {
    const allowed = a.toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    // Named with its port (localhost:4000): that host on that port only.
    if (/:\d+$/.test(allowed) && !allowed.startsWith("[")) return url.host.toLowerCase() === allowed;
    return host === allowed || host.endsWith(`.${allowed}`);
  });
}

/**
 * The element a target names, now: by role and accessible name, the nth of those. A target with no
 * name is the nth of those with no name, never the nth of every element of its role (that could be
 * "Delete account"). Where that finds too few (one inside a shadow root) and the snapshot's ref is
 * at hand, the ref the actor named. The rules a saved test made before matching rules had a version
 * (see locateSaved) replay through exactly this.
 */
export async function locate(page: Page, target: Target & { ref?: string }): Promise<Locator> {
  if (target.role === "item") return itemsNamed(page, target).nth(target.nth);
  // A bare box is no ARIA role: never looked for by role (the nth of every unnamed generic could be anything).
  if (target.role === "box") {
    if (target.ref) return page.locator(`aria-ref=${target.ref}`);
    const r = await bareBox(page, target);
    return "el" in r ? r.el : page.locator("xpath=/*[false()]");
  }
  const role = target.role as Parameters<Page["getByRole"]>[0];
  const all = target.name ? page.getByRole(role, { name: target.name, exact: true }) : page.getByRole(role, { name: /^$/ });
  if (target.ref && (await all.count().catch(() => 0)) <= target.nth) return page.locator(`aria-ref=${target.ref}`);
  return all.nth(target.nth);
}

/** What the actor is told when the element it named has gone since the look it chose from. */
export const STALE = "that element has gone from the page since the last look (look again)";

/** The element the actor named by its number in the latest look, itself: never another of the same name. */
export async function locateLive(page: Page, ref: string): Promise<{ el: Locator } | { missing: string; stale: true }> {
  const el = page.locator(`aria-ref=${ref}`);
  const n = await el.count().catch(() => 0);
  return n === 1 ? { el } : { missing: STALE, stale: true };
}

/**
 * The element the actor named, drawn again since the look (a form redrawn on each key, a list
 * re-rendered by a timer): its number is gone, but a person still sees the same thing. Found again by
 * a fresh look, by its role and name, only when it was the only one with them in that look and is the
 * only one now, and the same is around it (its row's other words and controls, never a field's value):
 * never one of several (the wrong row's button), never "Approve" on another record drawn in its place,
 * never with no name, never inside an embedded page. Every rule a press or a fill meets is then met on
 * the element found, as on any other.
 */
export async function refind(page: Page, target: Target & { same?: number; around?: string; look?: string }): Promise<Locator | undefined> {
  if (!target.name.trim() || target.frame || target.nth !== 0 || target.same !== 1) return undefined;
  // What is around it may differ only on a page that is, as a whole, the look the actor chose from (below).
  if (!target.around && !target.look) return undefined;
  const now = await observe(page).catch(() => undefined);
  if (!now) return undefined;
  const all = [...now.refs.values()].filter((t) => t.role === target.role && t.name === target.name && !t.frame);
  const one = all.length === 1 ? all[0]! : undefined;
  if (!one || one.same !== 1) return undefined;
  // A list that re-draws itself in another order (a timer rebuilding its rows): the page holds just what it
  // held in that look (every control, with its state, and the page's own words in order, the same), so the
  // one element with this role and name is the one the actor read, wherever it is now. Never for a
  // control that reads like deleting, paying, sending or ordering: there the row it is in must be the same.
  const samePage = Boolean(target.look) && now.keys === target.look && !DENY.some(([re]) => re.test(target.name));
  const sameRow = Boolean(target.around) && one.around === target.around;
  if (!sameRow && !samePage) return undefined;
  const el = page.locator(`aria-ref=${one.ref}`);
  return (await el.count().catch(() => 0)) === 1 ? el : undefined;
}

/** The matching rules a saved test is replayed by: 2 adds the counts (`of`), a test id, a link's address, words, and what an item is in. */
export const RULES = KNOWN_RULES;

/** Every visible plain row with these words (an item), inside what it was in when there is one: the deepest element that holds just them. */
function itemsNamed(page: Page | Frame, target: Pick<Target, "name" | "within">): Locator {
  // A long row's name was cut ("…"): it is the row that starts with those words.
  const cut = target.name.endsWith("…");
  const words = target.name.replace(/…$/, "").split(/\s+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const text = new RegExp(`^\\s*${words.join("\\s*")}${cut ? "" : "\\s*$"}`);
  return itemScope(page, target).getByText(text).filter({ visible: true });
}

/** Where an item is looked for: inside what it was in, when that was saved; else the whole page. */
function itemScope(page: Page | Frame, target: Pick<Target, "within">): Locator {
  const w = target.within;
  return w ? page.getByRole(w.role as Parameters<Page["getByRole"]>[0], w.name ? { name: w.name, exact: true } : { name: /^$/ }) : page.locator(":root");
}

/**
 * Runs in the page, self-contained: for each element, what it sits under (the nearest heading before
 * it in a box that holds both, or its row's other words) and the link it is or is in. Same-named
 * controls in a list ("Details" under each invoice) are told apart by this, not by their place.
 */
function contextFacts(els: Element[]): { near: string; href: string }[] {
  const norm = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
  const nearOf = (e: Element): string => {
    let depth = 0;
    for (let p = e.parentElement; p && p !== e.ownerDocument.body && depth < 8; p = p.parentElement, depth++) {
      const heads = [...p.querySelectorAll("h1, h2, h3, h4, h5, h6, [role=heading]")].filter((h) => !h.contains(e) && !e.contains(h) && Boolean(h.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING));
      const last = heads.at(-1);
      if (last && norm(last.textContent)) return `h:${norm(last.textContent).slice(0, 60)}`;
      if (p.matches("li, tr, [role=row], [role=listitem], article, [role=article]")) {
        const own = norm(e.textContent);
        const row = norm(p.textContent);
        const rest = norm(own ? row.replace(own, " ") : row);
        if (rest) return `r:${rest.slice(0, 60)}`;
      }
    }
    return "";
  };
  return els.map((e) => ({ near: nearOf(e), href: e.closest("a[href]")?.getAttribute("href") ?? "" }));
}

/** A frame's address as a target names it: its path, no query. */
const framePath = (url: string) => {
  try {
    return new URL(url).pathname;
  } catch {
    return "";
  }
};

/** Where a target is looked for: the page, or the embedded page of the same site it was saved in (by its path, and which of those it was). */
export function scopeOf(page: Page, t: Pick<Target, "frame">): Page | Frame | undefined {
  if (!t.frame) return page;
  return page.frames().filter((f) => f !== page.mainFrame() && framePath(f.url()) === t.frame!.path)[t.frame.nth];
}

/** A test id, as a CSS selector over the three attributes sites use. */
const testIdSelector = (id: string) => ["data-testid", "data-test", "data-qa"].map((a) => `[${a}="${id.replace(/["\\]/g, "\\$&")}"]`).join(",");

export type Located = { el: Locator; /** A named one found by its test id or address, not its name: its name may have changed. */ by?: "testid" | "address" } | { missing: string; /** More or fewer match than when it was saved: which is meant can't be told. */ ambiguous?: true };

/**
 * A saved target, found again. A test saved before the rules had a number replays as it always did
 * (role, name, nth). Under rules 2: a test id must match exactly one element; role and name must
 * match as many as when it was saved (`of`), or the target is ambiguous and is never clicked by its
 * place alone; then its link address, then its words, each only when exactly one matches. Never an
 * element of another role.
 */
export async function locateSaved(top: Page, target: Target, rules?: number, moved?: { savedOrigin?: string; start: string }): Promise<Located> {
  if (!rules) return { el: await locate(top, target) };
  // One saved inside an embedded page is looked for there only: never on the page around it.
  const page = scopeOf(top, target);
  if (!page) return { missing: "the embedded page it was in isn't there" };
  const count = (l: Locator) => l.count().catch(() => 0);
  if (target.testid) {
    const el = page.locator(testIdSelector(target.testid)).filter({ visible: true });
    const n = await count(el);
    if (n === 1) return target.name ? { el, by: "testid" } : { el };
    if (n > 1) return { missing: `${n} elements carry its test id`, ambiguous: true };
  }
  if (target.role === "box") return bareBox(page, target);
  // What it said or where it led, each only when exactly one matches: for one with no name, before
  // its place (a reordered list of pictures keeps each address with its picture).
  const byAddress = async (): Promise<Locator | undefined> => {
    if (target.href && target.role === "link") {
      // On another address of the same app, an absolute href on the saved origin is tried there too.
      for (const href of moved ? hrefsToTry(target.href, moved.savedOrigin, moved.start) : [target.href]) {
        const el = page.locator(`a[href="${href.replace(/["\\]/g, "\\$&")}"]`).filter({ visible: true });
        if ((await count(el)) === 1) return el;
      }
    }
    if (target.text) {
      const el = target.role === "item" ? itemScope(page, target).getByText(target.text).filter({ visible: true }) : page.getByRole(target.role as Parameters<Page["getByRole"]>[0], { includeHidden: true }).filter({ hasText: target.text }).filter({ visible: true });
      if ((await count(el)) === 1) return el;
    }
    return undefined;
  };
  if (!target.name) {
    const el = await byAddress();
    if (el) return { el };
  }
  const all = target.role === "item" ? itemsNamed(page, target) : target.name ? page.getByRole(target.role as Parameters<Page["getByRole"]>[0], { name: target.name, exact: true }) : page.getByRole(target.role as Parameters<Page["getByRole"]>[0], { name: /^$/ });
  const n = await count(all);
  // Several of the same name when it was saved: what each sits under, then where each leads, before
  // its place (a list sorted the other way keeps "Details" with its invoice).
  if (n > 0 && (target.near || (target.href && target.name))) {
    const facts = await all.evaluateAll(contextFacts).catch(() => [] as { near: string; href: string }[]);
    if (target.near) {
      const at = facts.flatMap((f, i) => (f.near === target.near ? [i] : []));
      if (at.length === 1) return { el: all.nth(at[0]!) };
    }
    if (target.href && target.name) {
      const at = facts.flatMap((f, i) => (f.href === target.href ? [i] : []));
      if (at.length === 1) return { el: all.nth(at[0]!) };
    }
    // What it was under is nowhere now: which one is meant can't be told.
    if (target.near && !facts.some((f) => f.near === target.near)) return { missing: `none of the ${n} that match sits where it did when it was saved`, ambiguous: true };
  }
  // `of` 0: it wasn't among those role and name count when it was saved, so its place among them means nothing.
  if (n > target.nth && (target.of === undefined || n === target.of)) return { el: all.nth(target.nth) };
  if (target.name) {
    const el = await byAddress();
    if (el) return { el, by: "address" };
  }
  if (!n) return { missing: "it isn't on the page" };
  return { missing: `${n} match now, where ${target.of ?? "fewer"} did when it was saved`, ambiguous: true };
}

/** The element at this index of document.querySelectorAll("*"): the same document order, never inside a shadow root. */
const nthElement = (page: Page | Frame, k: number) => page.locator(`xpath=(//*)[${k + 1}]`);

/** The bare boxes on the page now (bareTargets), each with what it sits under (contextFacts). */
async function bareCandidates(page: Page | Frame): Promise<{ at: number[]; near: string[]; all?: Locator }> {
  const at = await page.evaluate(bareTargets, null).then((r) => (Array.isArray(r) ? r : []), () => [] as number[]);
  if (!at.length) return { at, near: [] };
  const all = page.locator(`xpath=${at.map((k) => `(//*)[${k + 1}]`).join(" | ")}`);
  const near = await all.evaluateAll(contextFacts).then((f) => f.map((x) => x.near), () => [] as string[]);
  return { at, near, all };
}

/**
 * A saved bare box (role "box", no name), found again: among the bare boxes on the page now under the heading or
 * row it sat by (`near`), the nth, and only when exactly as many sit there as when it was saved (`of`). Otherwise
 * it can't be told which is meant, and nothing is pressed.
 */
export async function bareBox(page: Page | Frame, target: Pick<Target, "nth" | "near" | "of">): Promise<Located> {
  const c = await bareCandidates(page);
  if (!c.at.length) return { missing: "it isn't on the page" };
  const near = target.near ?? "";
  const here = c.at.filter((_k, j) => (c.near[j] ?? "") === near);
  if (!here.length) return { missing: `none of the ${c.at.length} drawn boxes sits where it did when it was saved`, ambiguous: true };
  if (target.of === undefined || here.length !== target.of || target.nth >= here.length) return { missing: `${here.length} drawn boxes sit there now, where ${target.of ?? "another number"} did when it was saved`, ambiguous: true };
  return { el: nthElement(page, here[target.nth]!) };
}

/**
 * Why a saved bare box, found by its place among the boxes (bareBox), mustn't be pressed now, or nothing: the
 * locator to press (`el`, a place in document order) or the boxes' place now names another element than the one
 * read before (`was`: an element came or went earlier in the page since), or that one is no bare box any more.
 * Nothing is pressed when it says something.
 */
export async function boxMoved(page: Page | Frame, target: Pick<Target, "nth" | "near" | "of">, el: Locator, was: ElementHandle<Element>): Promise<string | undefined> {
  const same = async (l: Locator) => {
    const h = await l.elementHandle({ timeout: 2000 }).catch(() => null);
    if (!h) return false;
    try {
      return await h.evaluate((a, b) => a === b, was).catch(() => false);
    } finally {
      await h.dispose().catch(() => {});
    }
  };
  if (!(await same(el))) return "another element sits at its place in the page now";
  const again = await bareBox(page, target);
  if (!("el" in again)) return again.missing;
  if (!(await same(again.el))) return "another element sits at its place among the drawn boxes now";
  if (!(await was.evaluate(bareTargets).catch(() => null))) return "it is no drawn box now";
  return undefined;
}

/** What a live bare box is saved as: its place among the bare boxes under the same heading or row, and how many sit there. */
export async function savedBox(page: Page | Frame, el: Locator, testid = ""): Promise<Target> {
  const out: Target = { role: "box", name: "", nth: 0, of: 0 };
  if (testid && testid.length <= 100) out.testid = testid;
  const c = await bareCandidates(page);
  if (!c.all) return out;
  let mine = -1;
  try {
    const handle = await el.elementHandle({ timeout: 2000 });
    mine = await c.all.evaluateAll((els, h) => els.indexOf(h as HTMLElement), handle);
    await handle?.dispose();
  } catch {
    return out;
  }
  if (mine < 0) return out;
  const near = c.near[mine] ?? "";
  const same = c.at.map((_k, j) => j).filter((j) => (c.near[j] ?? "") === near);
  out.nth = same.indexOf(mine);
  out.of = same.length;
  if (near && near.length <= 80) out.near = near;
  return out;
}

/**
 * Why a bare box (no name of its own) mustn't be pressed: what it sits under and its row's words read by the deny
 * rules (a wordless box in a "Delete account" row is that row's delete), or nothing.
 */
export async function boxRefused(el: Locator, ctx: ActContext): Promise<string | undefined> {
  const words = await el
    .evaluate((e) => {
      const norm = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
      const out: string[] = [];
      for (let p = e.parentElement, depth = 0; p && p !== document.body && depth < 6; p = p.parentElement, depth++) {
        const heads = [...p.querySelectorAll("h1, h2, h3, h4, h5, h6, [role=heading]")].filter((h) => !h.contains(e) && Boolean(h.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING));
        const last = heads.at(-1);
        if (last && norm(last.textContent)) {
          out.push(norm(last.textContent).slice(0, 80));
          break;
        }
      }
      const row = e.closest("li, tr, [role=row], [role=listitem], article, form, [role=article]");
      if (row) out.push(norm((row as HTMLElement).innerText).slice(0, 200));
      return out;
    }, undefined, { timeout: 2000 })
    .catch(() => [] as string[]);
  for (const w of words) {
    const why = refusedName(w);
    if (why) return `a drawn box with no words wasn't pressed: what it sits in ${why.replace(/^"[^"]*" wasn't pressed: /, "")} ("${ctx.mask(w.slice(0, 60))}")`;
  }
  return undefined;
}

/** Whether two names say anything alike: a word in common (any case), or either has no words. */
function shareAWord(a: string, b: string): boolean {
  const words = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  const x = words(a);
  const y = words(b);
  if (!x.size || !y.size) return true;
  for (const w of x) if (y.has(w)) return true;
  return false;
}

/**
 * What a live element is saved as, read before it is pressed (it may be gone after): its place
 * among those of its role and name as locateSaved counts them, how many there were, and, where
 * that alone won't find it again (it's hidden from roles, or has no name), its link or its words.
 */
async function savedIdentity(top: Page, el: Locator, t: Target, info: Inspected, mask: (s: string) => string): Promise<Target> {
  const page = scopeOf(top, t) ?? top;
  if (t.role === "box") return savedBox(page, el, info.testid);
  const all = t.role === "item" ? itemsNamed(page, t) : t.name ? page.getByRole(t.role as Parameters<Page["getByRole"]>[0], { name: t.name, exact: true }) : page.getByRole(t.role as Parameters<Page["getByRole"]>[0], { name: /^$/ });
  let nth = -1;
  let of = 0;
  try {
    const handle = await el.elementHandle({ timeout: 2000 });
    [nth, of] = await all.evaluateAll((els, h) => [els.indexOf(h as HTMLElement), els.length], handle);
    await handle?.dispose();
  } catch {
    // read nothing: saved as the snapshot counted it
  }
  // Not among those role and name count (hidden from roles): saved with `of` 0, so a replay never
  // takes its place among them for it.
  const out: Target = { role: t.role, name: t.name, nth: nth >= 0 ? nth : t.nth, of: nth >= 0 ? of : 0, ...(t.within ? { within: t.within } : {}), ...(t.frame ? { frame: t.frame } : {}) };
  if (info.testid && info.testid.length <= 100) out.testid = info.testid;
  let href: string | undefined;
  if (info.href && !/^(#|javascript:)/i.test(info.href)) {
    try {
      const abs = new URL(info.href, page.url());
      if (abs.origin === new URL(page.url()).origin && withoutSecrets(abs.href) === abs.href && info.href.length <= 300) href = info.href;
    } catch {
      // not an address
    }
  }
  if (nth < 0 || !t.name) {
    if (href) out.href = href;
    else if (info.text) out.text = mask(info.text.slice(0, 60));
  } else if (of > 1) {
    // Several of the same name: what it sits under, and where it leads, tell it from the others.
    if (href && t.role === "link") out.href = href;
    const near = await all.evaluateAll(contextFacts).then((f) => f[nth]?.near ?? "", () => "");
    if (near && mask(near) === near && near.length <= 80) out.near = near;
  }
  return out;
}

/** Why an action failed, in words the actor can use, and what kind of failure it was: never Playwright's call log. */
export type ErrorKind = "covered" | "hidden" | "stale" | "disabled" | "other";

/** Runs in the page: what covers the middle of an element, named as a person would (a layer by what has focus in it, a dialog, a label). Self-contained. */
function coverOf(e: Element): { name: string; what: string; role?: string } {
  const label = (x: Element | null) => (x ? (x.getAttribute("aria-label") || x.getAttribute("placeholder") || x.getAttribute("title") || x.getAttribute("alt") || "").replace(/\s+/g, " ").trim() : "");
  const r = e.getBoundingClientRect();
  const c = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  if (!c || c === e || e.contains(c)) return { name: "", what: "" };
  let layer: Element = c;
  // The cover's own branch, never a box that also holds the element (an app drawn in one root <div>
  // is the page, not a layer in front of it).
  while (layer.parentElement && layer.parentElement !== document.body && layer.parentElement !== document.documentElement && !layer.parentElement.contains(e)) layer = layer.parentElement;
  let a = document.activeElement;
  while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
  if (a && a !== document.body && layer.contains(a) && label(a)) {
    const kind = a.tagName === "INPUT" && (a as HTMLInputElement).type === "search" ? "search box" : a.tagName === "INPUT" || a.tagName === "TEXTAREA" ? "text box" : (a.getAttribute("role") || a.tagName.toLowerCase());
    return { name: label(a), what: `layer:${kind}` };
  }
  const dialog = c.closest("dialog, [role=dialog], [role=alertdialog], [aria-modal=true]");
  if (dialog && label(dialog) && !dialog.contains(e)) return { name: label(dialog), what: "dialog" };
  // A backdrop, the see-through layer next to an open dialog or side panel (often its sibling, not
  // inside it): named by the panel's label or first heading, so the actor presses Escape or its close.
  if (!dialog) {
    const text = (x: Element) => ((x as HTMLElement).innerText || "").replace(/\s+/g, " ").trim();
    const shown = (x: Element) => {
      const b = x.getBoundingClientRect();
      const s = getComputedStyle(x);
      return b.width > 0 && b.height > 0 && s.visibility !== "hidden" && s.display !== "none";
    };
    const vw = window.innerWidth || 1;
    const vh = window.innerHeight || 1;
    const fixedOf = (x: Element | null) => {
      for (; x && x !== document.body && x !== document.documentElement; x = x.parentElement) if (getComputedStyle(x).position === "fixed") return x;
      return null;
    };
    const panels: Element[] = [...document.querySelectorAll("dialog[open], [role=dialog], [role=alertdialog], [aria-modal=true]")];
    // A side panel fixed to the screen's left or right edge, most of its height: looked for inside the cover
    // (a wrapper that holds it) and beside the cover's own branch.
    for (let x: Element | null = c; x && x !== document.body; x = x.parentElement) {
      for (const sib of [...(x === c ? c.children : []), ...(x.parentElement ? x.parentElement.children : [])]) {
        if (sib === x || panels.includes(sib) || getComputedStyle(sib).position !== "fixed") continue;
        const b = sib.getBoundingClientRect();
        if (b.height >= vh * 0.6 && b.width < vw * 0.75 && (b.left <= 1 || b.right >= vw - 1)) panels.push(sib);
      }
    }
    const panel = panels.find((p) => shown(p) && !p.contains(e) && !p.contains(c) && p !== c);
    const cb = (fixedOf(c) ?? c).getBoundingClientRect();
    const big = cb.width * cb.height >= vw * vh * 0.5;
    const holds = panel ? c.contains(panel) : false;
    const nameOf = (p: Element) => {
      const by = p.getAttribute("aria-labelledby");
      const named = label(p) || (by ? by.split(/\s+/).map((id) => { const t = document.getElementById(id); return t ? text(t) : ""; }).join(" ").trim() : "");
      const h = p.querySelector("h1, h2, h3, h4, [role=heading]");
      return (named || (h ? text(h) : "")).slice(0, 60);
    };
    if (panel && big && (holds || !text(c))) return { name: nameOf(panel), what: "backdrop", role: panel.getAttribute("role") || (panel.tagName === "DIALOG" ? "dialog" : "panel") };
    if (!panel && big && fixedOf(c) && !text(fixedOf(c)!) && cb.width * cb.height >= vw * vh * 0.8) return { name: "", what: "backdrop" };
  }
  for (let x: Element | null = c; x && x !== document.body && !x.contains(e); x = x.parentElement) if (label(x)) return { name: label(x), what: "", ...(x.getAttribute("role") ? { role: x.getAttribute("role")! } : {}) };
  // A bar fixed to the screen (an app banner, a sticky footer) over the element: named by its words.
  for (let x: Element | null = c; x && x !== document.body && !x.contains(e); x = x.parentElement) {
    const pos = getComputedStyle(x).position;
    if (pos === "fixed" || pos === "sticky") return { name: ((x as HTMLElement).innerText || "").replace(/\s+/g, " ").trim().slice(0, 60), what: "fixed" };
  }
  return { name: ((c as HTMLElement).innerText || "").replace(/\s+/g, " ").trim().slice(0, 60), what: "" };
}

/** A tag in Playwright's call log, named by its label: `<div aria-label="Newsletter sign-up">` → "Newsletter sign-up". */
function tagLabel(tag: string | undefined): string {
  if (!tag) return "";
  for (const a of ["aria-label", "placeholder", "title", "alt"]) {
    const m = new RegExp(`\\b${a}="([^"]*)"`).exec(tag);
    if (m?.[1]?.trim()) return m[1].trim();
  }
  return "";
}

const quoted = (s: string, mask: (s: string) => string) => `"${mask(s.replace(/\s+/g, " ").trim().slice(0, 60))}"`;

/**
 * Playwright's error as the actor should hear it: covered (and by what), hidden, off screen,
 * disabled, gone; anything else, its first line. Names are quoted, clipped and masked. `el`, when
 * given, is read once in the page for what covers it.
 */
export async function explainError(message: string, o: { verb?: string; el?: Locator; mask?: (s: string) => string } = {}): Promise<{ error: string; kind: ErrorKind }> {
  const mask = o.mask ?? ((s: string) => s);
  const verb = o.verb ?? "click";
  const covers = [...message.matchAll(/(<[^>\n]+>)[^\n]*?(?: from (<[^>\n]+>)[^\n]*?)? (?:subtree )?intercepts pointer events/g)].at(-1);
  if (covers) {
    let by = "";
    const read = o.el ? await o.el.evaluate(coverOf, undefined, { timeout: 1500 }).catch(() => undefined) : undefined;
    if (read?.what.startsWith("layer:") && read.name) by = `an open layer (${quoted(read.name, mask)} ${read.what.slice(6)})`;
    else if (read?.what === "dialog" && read.name) by = `a dialog (${quoted(read.name, mask)})`;
    // An open panel's backdrop: Escape or the panel's own close button, never another bar on the page.
    else if (read?.what === "backdrop") return { error: `didn't ${verb}: it's covered by the open panel's backdrop${read.name ? ` (the ${read.role && read.role !== "panel" ? read.role : "panel"} ${quoted(read.name, mask)})` : ""}: press Escape or the panel's close button, then try again`, kind: "covered" };
    else if (read?.what === "fixed") return { error: `didn't ${verb}: it's covered by a bar fixed on the screen${read.name ? ` (${quoted(read.name, mask)})` : ""}: close the bar with its own button (a close, "Not now" or "Dismiss"), or scroll so it no longer covers`, kind: "covered" };
    else {
      const fromLog = tagLabel(covers[1]) || tagLabel(covers[2]);
      const named = fromLog || read?.name || "";
      // The cover's role too, when it has one ("the region "Promo"").
      by = named ? `${!fromLog && read?.role ? `the ${read.role} ` : ""}${quoted(named, mask)}` : "something else on the page";
    }
    return { error: `didn't ${verb}: it's covered by ${by}: use what is open, or press Escape to close it`, kind: "covered" };
  }
  if (/element is not attached|element was detached|not attached to the DOM|frame was detached/i.test(message)) return { error: STALE, kind: "stale" };
  // A date, time or date-and-time box given a value in another shape (Playwright's "Malformed value"; its log also says "visible").
  if (/malformed value/i.test(message)) return { error: `didn't ${verb}: the value isn't written the way this box takes it (a date box takes 2026-11-18, a date-and-time box 2026-11-18T09:00, a time box 09:00)`, kind: "other" };
  if (/outside of the viewport/i.test(message)) return { error: `didn't ${verb}: it's off screen and couldn't be scrolled to`, kind: "hidden" };
  if (/element is not enabled|element is disabled|\bdisabled\b/i.test(message)) return { error: `didn't ${verb}: it's disabled`, kind: "disabled" };
  if (/element is not visible|waiting for element to be visible/i.test(message)) return { error: `didn't ${verb}: it isn't visible now (it may be in a closed menu: open the menu first)`, kind: "hidden" };
  return { error: mask(message.split("\n")[0]!.slice(0, 160)), kind: "other" };
}

/**
 * A click as a person makes it, failing fast only when something covers it: tried first without
 * pressing (about 2.5s when covered), scrolled to once if need be, then pressed. One that is just not
 * ready yet (disabled, not shown, moving) gets the click's whole wait, as it always did; a checkbox,
 * radio or switch drawn hidden fails fast, so it is clicked through its label (`fast`).
 */
async function pressClick(el: Locator, fast?: RegExp, mods?: Modifier[], /** Called once nothing is left but the press itself (the action's record). */ before?: () => Promise<void>): Promise<void> {
  // Keys held for the click (a Shift-click), held for the trial too.
  const held = mods?.length ? { modifiers: [...mods] } : {};
  try {
    await el.click({ trial: true, timeout: 2500, ...held });
  } catch (error) {
    const said = error instanceof Error ? error.message : String(error);
    if (/intercepts pointer events/.test(said)) {
      await el.scrollIntoViewIfNeeded({ timeout: 1000 }).catch(() => {});
      await el.click({ trial: true, timeout: 1200, ...held });
    } else if (/outside of the viewport/.test(said)) {
      await el.scrollIntoViewIfNeeded({ timeout: 1000 }).catch(() => {});
    } else if (fast?.test(said)) {
      throw error;
    }
  }
  await before?.();
  await el.click({ timeout: ACTION_MS, ...held });
}

/** " with Shift held" for a press with keys held, else nothing. */
const heldWords = (action: CachedAction) => ("mods" in action && action.mods?.length ? ` with ${action.mods.join("+")} held` : "");

/** How an element is named in a label: "'Docs' link". */
const named = (t: Target, mask: (s: string) => string) => `${t.name ? `'${nameCut(mask(t.name))}' ` : ""}${t.role}`;

/** A long name cut at a word, with "…" to say so: "JavaScript / Reference / … Array…", never "Array.protot". */
function nameCut(name: string, n = 60): string {
  if (name.length <= n) return name;
  const cut = name.slice(0, n);
  const at = cut.lastIndexOf(" ");
  return `${(at > n / 2 ? cut.slice(0, at) : cut).replace(/[\s,;:.\/-]+$/, "")}…`;
}

/**
 * What the AI said it pressed at a point that has no words of its own (a key drawn on a canvas, an
 * icon-only tile): said in the label as the AI's own reading, so the history keeps which key or shape each
 * press was ("3", "Next", "star icon") and a long run of presses can be followed. Never evidence.
 */
export function pointSaid(what: string | undefined, mask: (s: string) => string = (s) => s): string {
  const w = String(what ?? "").replace(/\s+/g, " ").trim();
  return w ? ` (the AI aimed at '${mask(w).slice(0, 60)}')` : "";
}

/** An action as a person would say it, with --var values never shown: "Filling '{password}' into 'Password' textbox". */
export function labelOf(action: CachedAction, mask: (s: string) => string = (s) => s): string {
  switch (action.type) {
    case "click":
      return `Clicking on ${named(action.target, mask)}${heldWords(action)}`;
    case "hover":
      return `Hovering over ${named(action.target, mask)}`;
    case "fill":
      return `Filling ${action.madeUp ? "made-up " : ""}'${mask(action.value).slice(0, 60)}' into ${named(action.target, mask)}`;
    case "select":
      return `Selecting ${action.madeUp ? "made-up " : ""}'${mask(action.value).slice(0, 60)}' in ${named(action.target, mask)}`;
    case "type":
      return `Typing ${action.madeUp ? "made-up " : ""}'${mask(action.value).slice(0, 60)}' into ${action.into ? named(action.into, mask) : "the focused field"}`;
    case "press":
      return `Pressing ${action.key}`;
    case "scroll":
      return `Scrolling ${action.direction}${action.target ? ` in ${named(action.target, mask)}` : ""}`;
    case "navigate":
      return `Going to ${mask(action.url).slice(0, 100)}`;
    case "wait":
      return `Waiting ${(action.ms / 1000).toFixed(1)}s`;
    case "back":
      return "Going back";
    case "dblclick":
      if (action.text) return `Selecting the words '${mask(action.text).slice(0, 60)}' in ${named(action.target, mask)}`;
      return `Double-clicking on ${named(action.target, mask)}${heldWords(action)}`;
    case "rightclick":
      return `Right-clicking on ${named(action.target, mask)}${heldWords(action)}`;
    case "long_press":
      return `Long-pressing on ${named(action.target, mask)} for ${(action.ms / 1000).toFixed(1)}s`;
    case "check":
      return `Checking ${named(action.target, mask)}`;
    case "uncheck":
      return `Unchecking ${named(action.target, mask)}`;
    case "scroll_to":
      return `Scrolling to '${mask(action.text).slice(0, 60)}'${action.target ? ` in ${named(action.target, mask)}` : ""}`;
    case "upload":
      return `Uploading '${mask(/[\\/]/.test(action.value) ? basename(action.value) : action.value).slice(0, 60)}' to ${named(action.target, mask)}`;
    case "drag":
      return `Dragging ${action.target ? named(action.target, mask) : `'${mask(action.from ?? "").slice(0, 60)}'`} onto ${action.to ? named(action.to, mask) : `'${mask(action.onto ?? "").slice(0, 60)}'`}`;
    case "drag_at":
      return `Dragging ${named(action.target, mask)} by ${action.value.slice(0, 20)} px`;
    case "slide":
      return `Setting ${named(action.target, mask)} to ${mask(action.value).slice(0, 20)}`;
    case "switch_tab":
      return `Switching to tab ${action.value.slice(0, 4)}`;
    case "download":
      return `Downloading from ${named(action.target, mask)}`;
    case "click_at":
      return `${action.press === "right" ? "Right-clicking" : action.press === "double" ? "Double-clicking" : action.press === "drag" ? "Dragging" : action.press === "hover" ? "Hovering" : "Clicking"} at (${Math.round(action.x)}, ${Math.round(action.y)})${action.name ? ` on '${mask(action.name).slice(0, 60)}'` : pointSaid(action.what, mask)}${action.press === "drag" && action.by ? ` by ${action.by.slice(0, 20)} px` : ""}`;
  }
}

/**
 * Runs in the page, self-contained. What is at a point of the screen, through shadow roots: whether
 * it is something only drawn (a canvas, an svg, a picture, a plain box) or a control a person names (a
 * button, a link, a field: those are pressed by their number, never by a point), or an embedded page.
 */
function atPoint(at: [number, number]): { el: Element | null; drawn: boolean; control: string; frame: boolean; words: string[] } {
  let el: Element | null = document.elementFromPoint(at[0], at[1]);
  for (let i = 0; el?.shadowRoot && i < 20; i++) {
    const inner: Element | null = el.shadowRoot.elementFromPoint(at[0], at[1]);
    if (!inner || inner === el) break;
    el = inner;
  }
  if (!el) return { el: null, drawn: false, control: "", frame: false, words: [] };
  const norm = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
  const frame = el.tagName === "IFRAME" || el.tagName === "FRAME" || el.tagName === "OBJECT" || el.tagName === "EMBED";
  const drawn = /^(CANVAS|IMG|VIDEO|PICTURE)$/.test(el.tagName) || Boolean(el.closest("svg"));
  // The press reaches every element around the point (a click bubbles up, through shadow roots to their
  // hosts): each is read. A control a person names (a button, a link, a field, or a box clickable by its
  // code: an onclick, a tabindex, its own pointer cursor) is pressed by its number, never by a point.
  const CONTROL = "a[href], button, input, select, textarea, summary, [role=button], [role=link], [role=checkbox], [role=radio], [role=switch], [role=tab], [role=menuitem], [role=option], [contenteditable=true]";
  const up = (e: Element): Element | null => e.parentElement ?? ((e.getRootNode() as ShadowRoot).host ?? null);
  const BOUNDARY = /^(TR|LI|ARTICLE|SECTION|FORM|DIALOG|MAIN|BODY|HTML)$/;
  const words: string[] = [];
  let control = "";
  let bounded = false;
  for (let e: Element | null = el, depth = 0; e && e !== e.ownerDocument.documentElement && depth < 40; e = up(e), depth++) {
    const label = norm(e.getAttribute("aria-label") || e.getAttribute("title") || e.getAttribute("alt"));
    const own = norm((e as HTMLElement).innerText ?? e.textContent);
    const tab = e.getAttribute("tabindex");
    const parent = up(e);
    const pointer = getComputedStyle(e).cursor === "pointer" && !(parent && getComputedStyle(parent).cursor === "pointer");
    const coded = e.hasAttribute("onclick") || typeof (e as HTMLElement).onclick === "function" || (tab !== null && Number(tab) >= 0) || pointer;
    const isControl = e.matches(CONTROL) || (e !== el && coded) || (e === el && !drawn && coded);
    // What a press here could set off, read by the deny rules: every name around the point up to its row
    // or section, and the words of each element there that says it takes a click.
    if (!bounded) {
      if (label) words.push(label);
      if ((isControl || coded) && own && own.length <= 200) words.push(own);
    } else if (isControl && (label || own)) words.push(label || own.slice(0, 200));
    // A control inside an aria-hidden (or inert) part has no number in the snapshot: it is pressed at its
    // point, its words still read by the deny rules above.
    if (isControl && !control && (label || own) && !e.closest('[aria-hidden="true"], [inert]')) {
      const role = e.getAttribute("role") || e.tagName.toLowerCase();
      control = `${role} "${(label || own).slice(0, 60)}"`;
    }
    if (BOUNDARY.test(e.tagName) || /^(row|listitem|article|region|dialog|form)$/.test(e.getAttribute("role") ?? "")) bounded = true;
  }
  return { el, drawn, control, frame, words: [...new Set(words)].slice(0, 30) };
}

/**
 * Keys the actor may press: the ones a person uses to move about and submit, and the shortcuts sites
 * open their search with (Ctrl+K, ⌘K, "/"); never another shortcut that could do anything else.
 */
/** A browser's reload key ("F5", "Control+R", "Meta+Shift+R"): never pressed; navigate to the address it is on reloads. */
export function reloadKey(key: string): boolean {
  return /^(?:(?:Shift\+)?F5|(?:Control|Meta|Ctrl|Cmd)\+(?:Shift\+)?[Rr]|F5)$/.test(key.trim());
}
/** Said with a reload key it won't press: the way to reload that it has. */
export const RELOAD_KEY_HINT = ": to load the page again, navigate to the address it is on now (that is a reload)";

const KEYS = /^(Enter|Escape|Tab|Shift\+Tab|Space|Backspace|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|PageUp|PageDown|Home|End|Control\+K|Meta\+K|\/)$/;

/** The search shortcuts: what has focus is read first ("/" in a text field would type a slash). */
const SHORTCUTS = new Set(["Control+K", "Meta+K", "/"]);

/**
 * What has keyboard focus, read in the page: through shadow roots, and into an embedded page the
 * page may read (same origin). One of another site can't be read, so it is the frame itself.
 */
function deepFocus(): Element | null {
  let a = document.activeElement;
  for (let depth = 0; depth < 5; depth++) {
    while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
    if (!a || (a.tagName !== "IFRAME" && a.tagName !== "FRAME")) break;
    let inner: Document | null = null;
    try {
      inner = (a as HTMLIFrameElement).contentDocument;
    } catch {
      inner = null;
    }
    if (!inner?.activeElement || inner.activeElement === inner.body) break;
    a = inner.activeElement;
  }
  return a;
}

/** Runs in the page: whether this element has the keyboard focus now (through shadow roots). */
function hasFocus(e: Element): boolean {
  let a = e.ownerDocument.activeElement;
  while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
  return a === e;
}

/** Runs in the page: a field that suggests as it is typed into (a search box, a combobox, one with a list). */
function suggests(e: Element): boolean {
  const role = (e.getAttribute("role") || "").toLowerCase();
  const input = e as HTMLInputElement;
  return role === "combobox" || role === "searchbox" || e.hasAttribute("aria-autocomplete") || (e.tagName === "INPUT" && (input.type === "search" || Boolean(input.list)));
}

/**
 * A value typed into a field. Into one that suggests as it is typed into, all but the last character
 * is filled and the last is pressed as a key, so a site that listens for keys (not only for input)
 * reacts, as it would to a person.
 */
/** Why a stored value wasn't typed: its box couldn't be masked, nor the screen covered, just before the first key. */
export const KEY_REFUSED = "didn't type it: a stored value isn't typed now: its box couldn't be masked or the screen covered first (the video would show it)";

/**
 * A date, time or date-and-time written the way a browser's own date box takes it, when it can be
 * without a guess: "2026-11-02 09:30" into a date-and-time box is 2026-11-02T09:30, the date part into a
 * date box, the time part (and "9:30 pm" as 21:30) into a time box, 2026/11/02 as 2026-11-02. Anything
 * else (11/02/2026, day or month first?) is left as it was, and the box's own refusal says the format.
 */
export function dateForBox(type: string, value: string): string {
  const v = value.trim();
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?)?$/i.exec(v);
  const two = (n: string) => n.padStart(2, "0");
  const hour = (h: string, ap?: string) => {
    let n = Number(h);
    if (ap) n = (n % 12) + (/pm/i.test(ap) ? 12 : 0);
    return n <= 23 ? two(String(n)) : undefined;
  };
  if (m) {
    const date = `${m[1]}-${two(m[2]!)}-${two(m[3]!)}`;
    const h = m[4] !== undefined ? hour(m[4], m[7]) : undefined;
    const time = h !== undefined ? `${h}:${m[5]}${m[6] ? `:${m[6]}` : ""}` : undefined;
    if (type === "date") return date;
    if (type === "datetime-local") return time ? `${date}T${time}` : v;
    if (type === "time") return time ?? v;
    if (type === "month") return date.slice(0, 7);
    return v;
  }
  const t = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(v);
  if (t && type === "time") {
    const h = hour(t[1]!, t[4]);
    return h !== undefined ? `${h}:${t[2]}${t[3] ? `:${t[3]}` : ""}` : v;
  }
  return value;
}

const DATE_BOXES = new Set(["date", "datetime-local", "time", "month"]);

async function enter(el: Locator, value: string): Promise<Locator> {
  const chars = [...value];
  const keyed = chars.length > 0 && (await el.evaluate(suggests, undefined, { timeout: 2000 }).catch(() => false));
  if (!keyed) {
    const type = await el.evaluate((e) => (e.tagName === "INPUT" ? (e as HTMLInputElement).type : ""), undefined, { timeout: 2000 }).catch(() => "");
    if (DATE_BOXES.has(type)) value = dateForBox(type, value);
    await el.fill(value, { timeout: ACTION_MS });
    return el;
  }
  const who = await el.evaluate(fieldIdentity, undefined, { timeout: 2000 }).catch(() => ({ id: "", tag: "", name: "", label: "", placeholder: "" }));
  await el.fill(chars.slice(0, -1).join(""), { timeout: ACTION_MS });
  // The page may have drawn the field again on that input (a whole form redrawn with innerHTML on each
  // change, focus put back by id): the last key goes to the field as it is now, not the one that went.
  const now = await redrawn(el, who);
  await now.pressSequentially(chars.at(-1)!, { timeout: ACTION_MS });
  return now;
}

/**
 * Why a value isn't typed into a field drawn on a canvas, or nothing: a {name} value (an account's, a
 * --var's) or anything empty. What a canvas draws can't be blacked out in a picture of the screen.
 */
export function drawnTypeRefusal(value: string): string | undefined {
  if (!value) return "nothing to type";
  if (placeholderNames(value).length) return "nothing was typed: a {name} value is never typed into a field drawn on a canvas, where it can't be hidden in pictures of the screen";
  return undefined;
}

/** Runs in the page, self-contained: what finds a field again after its page draws it anew (not only its id). */
function fieldIdentity(e: Element): { id: string; tag: string; name: string; label: string; placeholder: string } {
  const f = e as HTMLInputElement;
  const by = (f.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((x) => (x ? document.getElementById(x)?.textContent ?? "" : "")).join(" ");
  const label = (f.getAttribute("aria-label") || by || [...(f.labels ?? [])].map((l) => l.textContent ?? "").join(" ") || "").replace(/\s+/g, " ").trim();
  return { id: f.id || "", tag: f.tagName.toLowerCase(), name: f.getAttribute("name") ?? "", label, placeholder: f.getAttribute("placeholder") ?? "" };
}

/**
 * The field after a redraw: itself while it is still on the page; otherwise the one like it now: by its
 * id, else its name attribute, its label, or its placeholder, each only when exactly one field has
 * it, the focused one first (a redraw that puts the focus back). None found again: left as it was (its
 * key then fails as before, and the AI is told).
 */
async function redrawn(el: Locator, who: ReturnType<typeof fieldIdentity>): Promise<Locator> {
  const attached = await el.evaluate((e) => e.isConnected, undefined, { timeout: 500 }).catch(() => false);
  if (attached) return el;
  const page = el.page();
  const q = (s: string) => s.replace(/["\\]/g, "\\$&");
  const tag = /^(input|textarea|select)$/.test(who.tag) ? who.tag : "";
  const ways: Locator[] = [];
  if (who.id) ways.push(page.locator(`[id="${q(who.id)}"]`));
  if (tag && who.name) ways.push(page.locator(`${tag}[name="${q(who.name)}"]`));
  if (who.label) ways.push(page.getByLabel(who.label, { exact: true }));
  if (who.placeholder) ways.push(page.getByPlaceholder(who.placeholder, { exact: true }));
  for (const way of ways) {
    const focused = way.and(page.locator(":focus"));
    if ((await focused.count().catch(() => 0)) === 1) return focused;
    if ((await way.count().catch(() => 0)) === 1) return way;
  }
  return el;
}

/**
 * The page's answer to an action, waited for as Playwright MCP does: the requests it started
 * (xhr, fetch, a page) within 500 ms of it, up to 3 s; the page itself if it went somewhere; then a
 * moment more. Only what the action started is waited on, never what was already going.
 */
function watchRequests(page: Page, tabs?: Tabs): { settle(): Promise<number>; stop(): void } {
  const kinds = new Set(["xhr", "fetch", "document"]);
  const pending = new Set<Request>();
  let seen = 0;
  let navigated = false;
  let windowEnd = Infinity;
  const started = (r: Request) => {
    if (!kinds.has(r.resourceType()) || Date.now() > windowEnd) return;
    pending.add(r);
    seen++;
  };
  const ended = (r: Request) => void pending.delete(r);
  const went = (f: Frame) => {
    if (f === page.mainFrame()) navigated = true;
  };
  // A window the action opened (a sign-in window answering the page) is waited on like a request,
  // until it closes, within the same few seconds: what it sends back shows in the next look.
  const popups = new Set<Page>();
  const opened = (p: Page) => {
    if (Date.now() > windowEnd) return;
    popups.add(p);
    seen++;
    p.once("close", () => popups.delete(p));
  };
  // Bound to the tab itself: `page` may be a Proxy for whichever tab is shown, and the tab shown when
  // stop() runs may be a window this action opened, so on/off through it would leave these bound.
  const own = realPage(page);
  own.on("request", started);
  own.on("requestfinished", ended);
  own.on("requestfailed", ended);
  own.on("framenavigated", went);
  own.on("popup", opened);
  // A window still loading has no page yet (Playwright names it once its first page answers), but
  // its first request is seen on the context: a page load from no tab of the run's is a window opening.
  let opening = false;
  let born = 0;
  const context = tabs ? page.context() : undefined;
  // Windows open before the action (one the guard left open, a sign-in window) are not openings.
  const before = new Set<Page>(context?.pages() ?? []);
  const windowRequest = (r: Request) => {
    if (Date.now() > windowEnd || !r.isNavigationRequest()) return;
    // A service worker's fetch has no frame either, and opens nothing.
    if (r.serviceWorker()) return;
    let from: Page | undefined;
    try {
      from = r.frame().page();
    } catch {
      from = undefined;
    }
    if (from && (tabs!.has(from) || before.has(from))) return;
    opening = true;
    seen++;
  };
  const bornPage = (p: Page) => {
    if (!opening || popups.has(p)) return;
    born++;
    popups.add(p);
    p.once("close", () => popups.delete(p));
  };
  context?.on("request", windowRequest);
  context?.on("page", bornPage);
  return {
    async settle() {
      const t = Date.now();
      windowEnd = t + SETTLE.window;
      try {
        while (Date.now() - t < SETTLE.max && (Date.now() < windowEnd || pending.size || [...popups].some((p) => !p.isClosed()))) await page.waitForTimeout(50);
        // A window the action opened is given time to load and be kept (shown as a tab) or closed
        // (followed here), so the next look is of the tab that will be shown, and says it opened.
        if (tabs && opening) for (const until = Date.now() + POPUP_KEPT_MS; !born && !popups.size && Date.now() < until; ) await page.waitForTimeout(100);
        if (tabs) await popupSettled([...popups], tabs, POPUP_KEPT_MS, (ms) => page.waitForTimeout(ms));
        if (navigated) await page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => {});
        if (seen || navigated) await page.waitForTimeout(SETTLE.after);
      } catch {
        // the page closed: nothing more to wait for
      }
      return Date.now() - t;
    },
    stop() {
      own.off("request", started);
      own.off("requestfinished", ended);
      own.off("requestfailed", ended);
      own.off("framenavigated", went);
      own.off("popup", opened);
      context?.off("request", windowRequest);
      context?.off("page", bornPage);
    },
  };
}

/** How long a settle waits at most, after the above, for a window the action opened to be kept or closed (the guard waits 10 s for it to load). */
export const POPUP_KEPT_MS = 10_000;
/** After a window loaded, how long the guard is given to keep or close it. */
const POPUP_DECIDE_MS = 1000;

/**
 * Waits until each window an action opened is either kept as one of the run's tabs or closed,
 * at most `maxMs`. True when none is left undecided.
 */
export async function popupSettled(popups: readonly Page[], tabs: Pick<Tabs, "has">, maxMs: number, wait: (ms: number) => Promise<unknown>): Promise<boolean> {
  // A window left open by the guard once it has loaded (a sign-in window answering its opener) is
  // decided too, after a moment: it is never waited on for long.
  const loadedAt = new Map<Page, number>();
  for (const p of popups) void p.waitForLoadState("domcontentloaded", { timeout: maxMs }).then(() => loadedAt.set(p, Date.now()), () => loadedAt.set(p, Date.now()));
  const undecided = () => popups.some((p) => !p.isClosed() && !tabs.has(p) && Date.now() < (loadedAt.get(p) ?? Infinity) + POPUP_DECIDE_MS);
  for (const until = Date.now() + maxMs; undecided() && Date.now() < until; ) await wait(100).catch(() => {});
  return !undecided();
}

/** How long a settle listens for what an action started, waits on it at most, and waits after. */
export const SETTLE = { window: 500, max: 3000, after: 250 } as const;

/** A value looks like a secret: a key, a token, a long run of mixed letters and digits. */
const SECRET_SHAPE = /^(?=.*\d)(?=.*[a-z])[\w~+/=.-]{20,}$|^(sk|pk|rk)[-_]|^gh[pousr]_|^eyJ/i;

export interface Values {
  /** --var values by name: typed as {name}, never shown. */
  vars: Record<string, string>;
  /** A test account's values ({admin.password}), asked for only when typed: never shown, never kept. */
  resolve?: (name: string) => string | undefined;
  /** The goal and the steps as given: words in them may be typed as they are. */
  given: string;
  /** What may be made up for "auto": nothing in a sign-in, never what a --var could fill. */
  madeUp?: MadeUpRules;
  /**
   * A value made when it is typed ({admin.totp}, {admin.email_code}, {admin.magic_link}): undefined
   * when the name isn't one. Never cached: a replay makes a new one.
   */
  /** `on`: the exact host the value would be typed on (a provider test code is typed only on a host marked as yours). */
  fresh?: (name: string, on?: string) => Promise<Fresh> | undefined;
  /**
   * The person's own words, the goal and the steps they gave (not the AI's plan): a typed value found
   * in neither these nor a --var was made up by the AI, and is labelled so, whoever put it in the step.
   */
  fromPerson?: string;
  /**
   * The run keeps a video or photos (or shows a live screen) with no cover over them: no {name} is
   * typed or opened. A recorded run has the cover (cover.ts) and never sets this; it is for a caller
   * that records some other way.
   */
  recording?: boolean;
}

/** Why a value can't be typed now: a {name} in a run that keeps video or photos. */
function recordedValue(values: Values, value: string): string | undefined {
  if (!values.recording || !usesPlaceholder(value)) return undefined;
  const names = placeholderNames(value).map((n) => `{${n}}`).join(", ");
  return `didn't type ${names}: this run's video and photos have no cover for it. A test that types a saved value must name it in its goal or steps`;
}

/** Text as compared for "did the person say it": one case, one space. */
const plainWords = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Whether a typed value came from the person's own words: it appears in them whole (not inside a
 * longer word), whatever its case or spacing. "Acme Ltd" is in "invoice Acme Ltd for 3 hours"; "Acme
 * Test Client" isn't, and nor is "3" in "30". An empty value types nothing, so it's never made up.
 */
/**
 * Whether every word of a typed value is one the person used, in any order ("Frost Rust" from "find
 * the video from frost the rust youtuber"): only for saying a value isn't made up. Addresses and codes
 * keep the stricter saidBy (the value as written).
 */
export function wordsGivenBy(value: string, words: string): boolean {
  const said = new Set(plainWords(words).split(/[^\p{L}\p{N}]+/u).filter(Boolean));
  const own = plainWords(value).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return own.length > 0 && own.every((w) => said.has(w));
}

export function saidBy(value: string, words: string): boolean {
  const v = plainWords(value);
  if (!v) return true;
  const text = plainWords(words);
  const word = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);
  for (let at = text.indexOf(v); at >= 0; at = text.indexOf(v, at + 1)) {
    const startsClean = !word(text[at - 1]) || !word(v[0]);
    const endsClean = !word(text[at + v.length]) || !word(v[v.length - 1]);
    if (startsClean && endsClean) return true;
  }
  return false;
}

/**
 * The values made at type time that some words use, made now ({admin.totp}, {admin.email_code}):
 * the values to type them with, or why the step can't go on, with its code.
 */
export async function freshFor(values: Values, raw: string, on?: string): Promise<{ values: Values } | { blocked: string }> {
  if (!values.fresh) return { values };
  const made: Record<string, string> = {};
  for (const name of placeholderNames(raw)) {
    if (name in values.vars) continue;
    const pending = values.fresh(name, on);
    if (!pending) continue;
    const got = await pending;
    if ("problem" in got) return { blocked: `${got.code}: ${got.problem}` };
    made[name] = got.value;
  }
  return Object.keys(made).length ? { values: { ...values, vars: { ...values.vars, ...made } } } : { values };
}

/**
 * A box the page names as its password box (its label, name or id says password or passcode) that is not a
 * password field, so it shows what is typed: on a local or test site only (localShopHost), a test password
 * may go in, since the page itself asks for it there; the box showing it is the site's defect, said in the
 * note. Never on a real site, where a password goes only into a password field.
 */
export async function visibleTestPassword(el: { evaluate: <R>(f: (e: Element) => R) => Promise<R> }, pageUrl: string): Promise<boolean> {
  if (!localShopHost(pageUrl)) return false;
  const words = await el.evaluate((e) => {
    const i = e as HTMLInputElement;
    const label = (i.labels && i.labels[0]?.textContent) || "";
    return `${i.getAttribute("aria-label") ?? ""} ${i.name ?? ""} ${i.id ?? ""} ${i.getAttribute("placeholder") ?? ""} ${label}`;
  }).catch(() => "");
  return /\b(pass ?word|passcode|passwd)\b/i.test(words);
}

export const SHOWN_PASSWORD_NOTE = "the page's password box shows what is typed (it isn't a password field): typed only because this is a local or test site";

/** The value to type, with {name}s filled in; or why it may not be typed. */
export function valueFor(raw: string, values: Values, password: boolean, /** A box named as a password box that shows what is typed, on a local or test site (visibleTestPassword): a test account's password may go in, said as the site's defect. */ shownPasswordBox = false): { value: string } | { refused: string } {
  const names = placeholderNames(raw);
  const lookup = (n: string) => (n in values.vars ? values.vars[n] : values.resolve?.(n));
  const unknown = names.find((n) => lookup(n) === undefined);
  if (unknown) return { refused: unknown.includes(".") ? `there's no value for {${unknown}} (the account isn't set up, or its ${unknown.split(".")[1]} isn't stored)` : `there's no --var ${unknown}` };
  // A password, by its handle, goes only into a password field: never into a box that shows what is typed.
  if (!password && !shownPasswordBox && names.some(isPasswordName)) return { refused: `{${names.find(isPasswordName)!}} is a password: it is only typed into a password field` };
  const value = fillPlaceholders(raw, lookup);
  if (password && !ONE_PLACEHOLDER.test(raw.trim())) return { refused: "a password field only takes a --var value" };
  if (!names.length && SECRET_SHAPE.test(raw) && !values.given.toLowerCase().includes(raw.toLowerCase())) return { refused: "it looks like a secret nobody gave the test" };
  return { value };
}

export type Outcome =
  | {
      done: CachedAction;
      label: string;
      /** What came of it that the actor should know: "the form wasn't sent: Email (Please fill out this field.)". */
      note?: string;
      /** How long the page took to answer it (what it started, a page it went to, a wait asked for): the "slow" friction counts this, never the tool's own time. */
      settledMs?: number;
      /** A drag the browser measured: the dragged thing's words show in the box it was dropped in after, and didn't before. */
      landed?: boolean;
      /** Words selected by this action: "new" when the selection changed to them, "same" when they were already selected. */
      selected?: "new" | "same";
      /** The form the field typed in, or the control pressed, belongs to (its key in the page), and whether the press was its submit control. */
      form?: { key: string; submits: boolean };
      /** What a guide needs about it (a click, fill, select, press or open): its box and photo, read just before the press. */
      record?: ActionRecord;
    }
  | {
      blocked: string;
      label: string;
      /** A guide's stop (ActContext.stopShown): the control it stopped before, its box and photo. */
      record?: ActionRecord;
      /** A guide's stop: that press as a replay finds it again, marked never to be pressed (CachedAction stop). */
      stop?: Extract<CachedAction, { type: "click" }>;
    }
  | { error: string; label: string; /** A value it won't make up was needed: the --var name to pass. */ needs?: string; /** What kind of failure (covered, hidden, stale, disabled): the loop guards count them. */ kind?: ErrorKind };

export interface ActContext {
  page: Page;
  start: string;
  allowHosts: readonly string[];
  values: Values;
  mask: (s: string) => string;
  /** Set by the run when a navigation off the site was stopped (see guardSite). */
  offSite: () => string | undefined;
  /** A visitor's test: nothing that signs in or makes an account is pressed, and no password is typed. */
  visitor?: boolean;
  /** The test is about cookies or consent: a "Cookie choices" control may be pressed (reopensConsent). */
  aboutCookies?: boolean;
  /**
   * A test's After (its clean-up, a teardown): the names of what its setup made. A control that
   * only reads like deleting may be pressed when its name, or the short dialog it's in, names one.
   */
  mayRemove?: readonly string[];
  /**
   * This run signs in as (or signs up) a test account on `host`, marked as the person's own, so a
   * "send code / send link" button may be pressed there, at most 3 times (`count` is the run's).
   * Never set for a visitor's test.
   */
  codeSends?: { host: string; signUp?: boolean; count: { n: number } };
  /** The matching rules of the saved test being replayed (RULES); none for a test saved before they had a number. */
  rules?: number;
  /** The saved test's origin when the run is on another address of the same app: its addresses move to the run's. */
  savedOrigin?: string;
  /** Hosts treated as a sign-in provider's, beside the listed ones (a test's fake provider): nothing is typed there. */
  providerHosts?: readonly string[];
  /** The fields a secret or a {name} value was typed into, painted over in every picture (maskshot.ts). */
  secretFields?: import("./maskshot.ts").SecretFields;
  /**
   * Called just before the first key of a typed value, once any code in it is made: false and nothing is
   * typed (the run's cover couldn't mask the box, or put its card up, for a stored value).
   */
  beforeKey?: (el: Locator) => Promise<boolean>;
  /**
   * This run may pay, in a provider's test mode only, on `owned` hosts (RunOptions.payments).
   * `finalPresses` is the run's count (one per run: never tried again); `now` is the checkout's mode
   * read at the start of this action; `armed`: this action's press is a final pay press the gate let through.
   */
  pay?: { owned: readonly string[]; finalPresses: { n: number }; now?: PayModeResult; armed?: boolean };
  /**
   * The exact hosts (port included) a test account's values may be typed on: the account's own, and
   * hosts marked as the person's or where they said it's their own account. Unset: no account values.
   * A field on any other host gets nothing typed, before a code is even made or asked for.
   */
  accountHosts?: readonly string[];
  /** The account values' names ({admin.password}, {admin.totp}): the ones accountHosts guards. */
  accountNames?: ReadonlySet<string>;
  /** Signed in with the person's own account on a site that isn't theirs: refusedOnOwnAccount holds too. */
  notOwned?: boolean;
  /** The run's host is one the person marked as theirs (RunOptions.ownedHost): a form may be sent to it (offsiteSendWhy). */
  ownedHost?: boolean;
  /** The run's tabs, when a window the page opens is kept (switch_tab); unset: it is followed in the first tab, as before. */
  tabs?: Tabs;
  /** Where the built-in sample files are made (a test's own folder); the machine's temp folder when unset. */
  samples?: string;
  /** The project's files folder (contextmachines/files/, files.ts): an upload of "@name" gives only a file from there. */
  projectFiles?: string;
  /** The plain values this run typed (never a password or a {name} value): a control named by one isn't read as paying (ownWordsOnly). */
  typed?: string[];
  /** This action's element as a record of a list or board, read in the page (recordOf): its own title. Set by act, per action. */
  record?: { title: string; toggle: boolean };
  /**
   * On a local address (localShopHost), a buy, checkout or order press may happen
   * (localShopAllows). `now`: the checkout's mode read at the start of this action; `used`: the name
   * of the press it let through in this action, for the run's log.
   */
  localShop?: { now?: PayModeResult; used?: string };
  /**
   * The local-address rule for the other stops (localAskAllows): on a local address only, a delete or a
   * "send code" press the goal itself asks for. `used`: the name of the press it let through in this action.
   */
  localAsk?: { goal: string; used?: string };
  /**
   * The deletes the goal's own words ask for (goalRemoves), on any host: a delete control that fits them
   * may be pressed (goalRemoveAllows). Never set for a visitor's test, nor with the person's own account
   * on a site that isn't theirs. `used`: the name of the press it let through in this action.
   */
  goalRemove?: { asks: readonly GoalRemove[]; used?: string };
  /**
   * Each click, fill, select, press and open gets a record (ActionRecord: its box and a photo just before
   * the press), its photo saved here. Unset: no records (a run that keeps no media).
   */
  photos?: ActionPhotos;
  /**
   * A guide's run (D3): a press refused by the deny list still gets its record (its box and a photo), so the
   * guide can show the control it stopped before. Nothing more is done: the press stays refused.
   */
  stopShown?: boolean;
}

/** At most this many typed values are kept for ownWordsOnly. */
const TYPED_MAX = 50;

/** Notes a plain value as typed by this run (never a password, a {name} value or a made-up secret). */
function noteTyped(ctx: ActContext, raw: string, value: string, password: boolean): void {
  if (!ctx.typed || password || placeholderNames(raw).length) return;
  const v = value.replace(/\s+/g, " ").trim();
  if (v.length < 3 || v.length > 120 || ctx.typed.includes(v)) return;
  ctx.typed.push(v);
  if (ctx.typed.length > TYPED_MAX) ctx.typed.shift();
}

/**
 * Runs in the page, so it is self-contained: the element as a record of a list or board (a to-do's
 * checkbox, a board's card), with its own title; or null. A record is a checkbox or switch, or an
 * element nothing presses (not a button, a link, a field, an option or a menu item, nor one drawn to
 * be clicked), inside a box (itself, or up to 4 around it) that has a twin on the page: the same tag,
 * class, role and test-id stem (a bare box only beside its twin, in the same parent). A non-checkbox
 * record's title is its whole text, and the box's text starts with it.
 */
function recordOf(e: Element): { title: string; toggle: boolean } | null {
  const sq = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
  const role = (e.getAttribute("role") || "").toLowerCase();
  const type = (e.getAttribute("type") || "").toLowerCase();
  const toggle = (e.tagName === "INPUT" && type === "checkbox") || role === "checkbox" || role === "switch";
  let title = "";
  if (toggle) {
    const by = (e.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean).map((id) => e.ownerDocument.getElementById(id)?.textContent ?? "").join(" ");
    const labels = [...((e as HTMLInputElement).labels ?? [])].map((l) => l.textContent ?? "").join(" ");
    title = sq(e.getAttribute("aria-label")) || sq(by) || sq(labels) || (e.tagName === "INPUT" ? "" : sq(e.textContent));
  } else {
    const pressable = "a[href], button, input, select, textarea, summary, label, [contenteditable=''], [contenteditable=true], [onclick], [role=button], [role=link], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=tab], [role=radio], [role=option], [role=combobox], [role=slider], [role=textbox]";
    if (e.closest(pressable) || e.querySelector(pressable)) return null;
    if (getComputedStyle(e).cursor === "pointer") return null;
    title = sq(e.textContent);
  }
  if (title.length < 3 || title.length > 120) return null;
  const stem = (x: Element) => (x.getAttribute("data-testid") || x.getAttribute("data-test") || x.getAttribute("data-qa") || "").toLowerCase().match(/^[a-z]+/)?.[0] ?? "";
  const sig = (x: Element) => [x.tagName, sq(x.getAttribute("class")), x.getAttribute("role") || "", stem(x), x.getAttribute("class") ? "" : sq(x.getAttribute("style"))].join("|");
  const bare = (x: Element) => !x.getAttribute("class") && !x.getAttribute("role") && !stem(x) && !x.getAttribute("style");
  let box: Element | null = e;
  for (let up = 0; box && up <= 4 && box !== e.ownerDocument.body; up++, box = box.parentElement) {
    const text = sq(box.textContent);
    if (!text.toLowerCase().startsWith(title.toLowerCase())) {
      if (!toggle) return null;
      continue;
    }
    const s = sig(box);
    const b = box;
    const twins = bare(box) ? [...(box.parentElement?.children ?? [])].filter((x) => x !== b && sig(x) === s) : [...e.ownerDocument.getElementsByTagName(box.tagName)].slice(0, 3000).filter((x) => x !== b && !x.contains(b) && !b.contains(x) && sig(x) === s);
    if (twins.length) return { title, toggle };
  }
  return null;
}

/** The exact host of an address (port included, lowercased), or "". */
function exactHost(address: string): string {
  try {
    return new URL(address).host.toLowerCase();
  } catch {
    return "";
  }
}

/** The account values' names in what is to be typed ({admin.password}): never a --var's. */
const accountNamesIn = (ctx: Pick<ActContext, "accountNames" | "values">, raw: string) => placeholderNames(raw).filter((n) => !(n in ctx.values.vars) && (ctx.accountNames?.has(n) || n.includes(".")));

/**
 * Why an account's value may not be typed (or opened) here, or nothing: the field's own page and the
 * top page must both be on one of the account's exact hosts. A --var keeps its own rule.
 */
export function accountHostRefused(ctx: Pick<ActContext, "accountHosts" | "accountNames" | "values" | "notOwned">, raw: string, doc: string, top: string): string | undefined {
  if (!ctx.accountHosts) return undefined;
  const names = accountNamesIn(ctx, raw);
  if (!names.length) return undefined;
  const own = ctx.accountHosts[0] ?? "";
  for (const u of [/^https?:/.test(doc) ? doc : top, top]) {
    const h = exactHost(u);
    if (h && ctx.accountHosts.includes(h)) continue;
    const base = `nothing was typed: {${names[0]}} is for ${own}, and this field is on ${h || "another page"}`;
    const otherSite = !h || siteOf(new URL(`http://${h}`).hostname) !== siteOf(new URL(`http://${own || "x.invalid"}`).hostname);
    // Your own account on a site that isn't yours: never typed on another site, whatever is said (no fix offered).
    if (otherSite && ctx.notOwned) return `${base}, a different site from ${own}. Your account's values are typed only on its own site.`;
    if (!h) return `${base}.`;
    return `${base}${otherSite ? `, a different site from ${own}` : ", another host of the same site"}. If ${h} is where you sign in to ${own}, say so once: npx contextmachines accounts sign-in ${h}`;
  }
  return undefined;
}

/**
 * accountHostRefused again, right before typing, read fresh: the field's own page and the top page now.
 * A field that is gone (its page moved on) gets nothing typed either.
 */
async function hostNow(ctx: ActContext, raw: string, el: Locator, page: Page): Promise<string | undefined> {
  if (!ctx.accountHosts || !accountNamesIn(ctx, raw).length) return undefined;
  const doc = await el.evaluate((e) => (e.isConnected ? e.ownerDocument.URL : ""), undefined, { timeout: 3000 }).catch(() => "");
  if (!doc) return "nothing was typed: the field was gone when the value was ready (the page moved on)";
  return accountHostRefused(ctx, raw, doc, page.url());
}

const ACTION_MS = 8000;

/**
 * A hover the actor named by words, not by a number: a menu whose name is drawn as plain words (no
 * role, no pointer, its opening only in script on mouseenter) has no number in any look, as Playwright's
 * getByText('Account').hover() is how a person's test reaches it. The words: its `text`, or a `ref`
 * that is no number ("Account"), when the look has no such ref. Only for hover (nothing is pressed).
 */
export function hoverWords(action: unknown, refs?: { has(ref: string): boolean }): string | undefined {
  const a = action as { type?: unknown; ref?: unknown; text?: unknown } | null;
  if (!a || typeof a !== "object" || a.type !== "hover" || "target" in a) return undefined;
  const ref = typeof a.ref === "string" ? a.ref.trim() : "";
  if (ref && refs?.has(ref)) return undefined;
  const text = typeof a.text === "string" ? a.text.replace(/\s+/g, " ").trim() : "";
  const words = text || (ref && !/^(f\d+)?e\d+$/.test(ref) ? ref.replace(/\s+/g, " ").trim() : "");
  return words && words.length <= 80 ? words : undefined;
}

/** A target as it is saved: never the snapshot's ref. */
const plain = (t: Target & { ref?: string; same?: number; around?: string; look?: string }): Target => {
  const { ref: _ref, same: _same, around: _around, look: _look, ...rest } = t;
  return rest;
};

/** What an element is, as the safety rules need it, read in the page. */
interface Inspected {
  /** "typing": a field Enter submits from; "control": something Enter or Space presses; "frame": inside an embedded page; "none": nothing focused. */
  kind: "typing" | "control" | "frame" | "none";
  /** Its name as a person reads it: aria-label, aria-labelledby, a button's value or alt, its words. */
  name: string;
  /** The link it is, or is inside. */
  href: string;
  /** For a field in a form: the name of the button Enter would press. */
  submitter: string;
  /** A submit button, or a field Enter submits from: whether its form can be left unsent. */
  submits: boolean;
  /** Its form's key in the page (the document, the form's place among its forms, its id and action), or "" with none. */
  formKey?: string;
  /** The words of the dialog it's in, when it's in a short one. */
  dialog: string;
  /** It sits in a consent or cookie layer, however long the layer's words. */
  consentLayer?: boolean;
  /** A submit button, or a field Enter submits from, whose form sends a message (a contact or feedback form): why, or "". */
  message: string;
  /**
   * A submit button, or a field Enter submits from, whose form takes a person's contact details (an
   * email or phone box and another box to write in) and is no sign-in (no password box) and no search:
   * a lead, a request or an application form. Why, or "". Refused off a local or owned host (offsiteSendWhy).
   */
  details?: string;
  /**
   * Its form (or, with no form, its page) has a password or a one-time code box shown (a sign-in), or its
   * form is a search (role=search, a search box, or sent by GET with one box): never refused as a send off-site.
   */
  notASend?: boolean;
  /** Its own test id (data-testid, data-test, data-qa), or "". */
  testid: string;
  /** Its visible words, the first 80 characters. */
  text: string;
  /** Every word that names it: its label, labels, placeholder, title, value and words, for "is this the element meant". */
  words: string;
  /** The address of the document it is in: the page's, or an embedded page's. */
  doc: string;
  /** What a field is labelled, never what it holds: its aria-label, aria-labelledby, <label>s, placeholder and title. */
  label: string;
  /**
   * For a control with no name of letters or digits (an icon-only button): what else marks it, its
   * title, description, test ids, id and class words, an inner picture's title, `use` address, alt or
   * file name, and the icon glyph as a word (refusedUnnamed reads it). "" for a named control.
   */
  hint: string;
  /** For an unnamed control: whether it sits in a row, a list item or a card (a thing it may act on). */
  inRow: boolean;
  /** For an unnamed control: whether it sits in a dialog, a drawer, a toast or a banner (its X closes that). */
  inDialog: boolean;
  /** For an unnamed control in a row or card: that row's words, the first 200 characters (removeAllowed reads them). */
  around: string;
}

/**
 * Runs in the page, so it is self-contained. For a field, the button Enter presses is the form's
 * first submit button in tree order, wherever it sits (a button outside with form=, an image input),
 * as the browser picks it.
 */
function inspect(e: Element | null): Inspected {
  const nameOf = (x: Element | null | undefined): string => {
    if (!x) return "";
    const by = x.getAttribute("aria-labelledby");
    const labelled = by ? by.split(/\s+/).map((id) => x.ownerDocument.getElementById(id)?.textContent ?? "").join(" ") : "";
    const input = x as HTMLInputElement;
    const own = x.tagName === "INPUT" ? input.value || input.alt || "" : "";
    return (x.getAttribute("aria-label") || labelled || own || x.getAttribute("alt") || x.textContent || x.getAttribute("title") || "").replace(/\s+/g, " ").trim();
  };
  const none: Inspected = { kind: "none", name: "", href: "", submitter: "", submits: false, dialog: "", message: "", testid: "", text: "", words: "", doc: e?.ownerDocument?.URL ?? "", label: "", hint: "", inRow: false, inDialog: false, around: "" };
  if (!e || e === e.ownerDocument.body || e === e.ownerDocument.documentElement) return none;
  if (e.tagName === "IFRAME" || e.tagName === "FRAME") return { ...none, kind: "frame" };
  const type = (e.getAttribute("type") || "").toLowerCase();
  const typing = e.tagName === "TEXTAREA" || e.tagName === "SELECT" || (e as HTMLElement).isContentEditable || (e.tagName === "INPUT" && !["submit", "image", "button", "reset", "checkbox", "radio", "file", "color", "range"].includes(type));
  const form = (e as HTMLInputElement).form ?? null;
  const isSubmit = (x: Element) => (x.tagName === "BUTTON" && (x as HTMLButtonElement).type === "submit") || (x.tagName === "INPUT" && ["submit", "image"].includes((x as HTMLInputElement).type));
  // form.elements leaves out image inputs: they're added, and the first in the page's order is the one.
  const candidates = form ? [...form.elements, ...form.querySelectorAll("input[type=image]"), ...(form.id ? e.ownerDocument.querySelectorAll(`input[type=image][form="${CSS.escape(form.id)}"]`) : [])].filter(isSubmit) : [];
  const def = candidates.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))[0];
  const dialog = e.closest("dialog, [role=dialog], [role=alertdialog]");
  const dialogWords = (dialog?.textContent ?? "").replace(/\s+/g, " ").trim();
  // In a consent or cookie layer (an open dialog, or a box named for consent, cookies or privacy, that reads like one), however long its words.
  let consentLayer = false;
  for (let x = e.parentElement; x && x !== e.ownerDocument.body && !consentLayer; x = x.parentElement) {
    const layer = x.matches("dialog, [role=dialog], [role=alertdialog], [aria-modal=true]") || /consent|cookie|privacy|cmp|gdpr|tcf/i.test(`${x.id} ${x.getAttribute("class") ?? ""}`);
    if (layer && /\b(cookies?|consent|privacy (choices|settings|preferences)|your data)\b/i.test((x.textContent ?? "").slice(0, 8000))) consentLayer = true;
  }
  // A form that sends a message whatever its button says ("Submit"): one with a field for the message,
  // or one on a contact or feedback page that takes words or an email. A search (GET, no text box) isn't.
  let message = "";
  let details = "";
  const searchForm = Boolean(form) && (form!.matches("[role=search]") || Boolean(form!.closest("[role=search]")) || Boolean(form!.querySelector("input[type=search]")) || ((form!.getAttribute("method") || "get").toLowerCase() === "get" && [...form!.querySelectorAll("input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=checkbox]):not([type=radio]):not([type=image]), textarea, select")].filter((x) => x.tagName !== "SELECT").every((x, _, all) => all.length === 1 && x.tagName === "INPUT" && ["text", "search", ""].includes((x.getAttribute("type") || "").toLowerCase()) && !/e-?mail|phone|tel\b|name/i.test(`${x.getAttribute("name") ?? ""} ${x.id} ${x.getAttribute("placeholder") ?? ""} ${x.getAttribute("autocomplete") ?? ""}`))));
  const signIn = searchForm || [...(form ?? e.ownerDocument).querySelectorAll("input")].some((x) => x.getClientRects().length > 0 && (x.type === "password" || /one-time-code/i.test(x.autocomplete) || /\b(otp|one[- ]?time|verification code|security code|2fa|totp)\b/i.test(`${x.name} ${x.id} ${x.getAttribute("aria-label") ?? ""} ${x.placeholder}`)));
  if (form && (typing ? e.tagName === "INPUT" : isSubmit(e))) {
    const said = (x: Element) => [x.getAttribute("name"), x.id, x.getAttribute("aria-label"), x.getAttribute("placeholder"), ...[...((x as HTMLInputElement).labels ?? [])].map((l) => l.textContent)].join(" ").toLowerCase();
    // A text box drawn nowhere (display: none: a widget's answer field) is no box a person writes in.
    const fields = [...form.elements].filter((x) => x.tagName !== "TEXTAREA" || (x as HTMLElement).getClientRects().length > 0);
    const box = fields.find((x) => x.tagName === "TEXTAREA" || /\b(message|comments?|feedback|enquiry|inquiry)\b/.test(said(x)));
    const words = [form.getAttribute("aria-label"), form.querySelector("legend, h1, h2, h3")?.textContent, e.ownerDocument.title, e.ownerDocument.querySelector("h1")?.textContent].join(" ").replace(/\s+/g, " ").toLowerCase();
    const contact = /\b(contact|feedback|get in touch|enquir(y|ies)|inquir(y|ies)|write to us|message us|support request|report (a|an) (problem|issue|bug))\b/.test(words);
    const takesWords = fields.some((x) => x.tagName === "TEXTAREA" || (x as HTMLInputElement).type === "email");
    // A box for the person's own record (a note's body), sent by "Save", "Create" or "Add", with no one to
    // send it to (no email or recipient field) and not on a contact page: kept, not sent to anyone.
    const button = (typing ? def : e) ?? null;
    const keeps = Boolean(button) && /^(save|create|add|update)\b/i.test(nameOf(button!).trim()) && !/\b(send|post|publish|share|submit|comment|reply|message)\b/i.test(nameOf(button!));
    const toSomeone = fields.some((x) => (x as HTMLInputElement).type === "email" || /\b(to|recipients?|cc|bcc|subject)\b/.test(said(x)));
    if (box && box.tagName === "TEXTAREA" && (form.method || "get").toLowerCase() === "get" && !contact) message = "";
    else if (box && box.tagName === "TEXTAREA" && keeps && !toSomeone && !contact && !/\b(message|comments?|feedback|enquiry|inquiry)\b/.test(said(box))) message = "";
    else if (box) message = `its form has a field for a message ('${said(box).replace(/\s+/g, " ").trim().slice(0, 40)}')`;
    else if (contact && takesWords && (form.method || "get").toLowerCase() !== "get") message = "its form is a contact or feedback form";
    // A lead, request or application form: an email or a phone and one more box to write in, no password
    // (a sign-in, the person's own account), no search, sent by a button that doesn't only keep or search.
    const shown = fields.filter((x) => (x as HTMLElement).getClientRects().length > 0 && !(x as HTMLInputElement).disabled);
    const writes = shown.filter((x) => x.tagName === "TEXTAREA" || (x.tagName === "INPUT" && ["text", "email", "tel", "url", "number", ""].includes(((x as HTMLInputElement).getAttribute("type") || "").toLowerCase())));
    const reach = writes.find((x) => ["email", "tel"].includes((x as HTMLInputElement).type) || /\b(e-?mail|phone|mobile|tel)\b/.test(said(x)));
    const password = [...form.elements].some((x) => (x as HTMLInputElement).type === "password");
    const search = form.matches("[role=search]") || Boolean(form.closest("[role=search]")) || [...form.elements].some((x) => (x as HTMLInputElement).type === "search");
    const btn = button ? nameOf(button).trim() : "";
    if (!message && reach && writes.length >= 2 && !password && !search && !/^(save|update|search|filter|find|apply filters?|sort|next|back|previous|continue)\b/i.test(btn) && !/\b(sign|log)[ -]?(in|on)\b/i.test(btn)) details = `its form sends your contact details ('${said(reach).replace(/\s+/g, " ").trim().slice(0, 40)}') to the site`;
  }
  const html = e as HTMLInputElement;
  const words = [nameOf(e), ...[...(html.labels ?? [])].map((l) => l.textContent ?? ""), e.getAttribute("placeholder"), e.getAttribute("title"), html.value, e.textContent].filter(Boolean).join(" ").replace(/\s+/g, " ").trim().slice(0, 400);
  const labelledBy = (e.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean).map((id) => e.ownerDocument.getElementById(id)?.textContent ?? "");
  const label = [e.getAttribute("aria-label"), ...labelledBy, ...[...(html.labels ?? [])].map((l) => l.textContent ?? ""), e.getAttribute("placeholder"), e.getAttribute("title")].filter(Boolean).join(" ").replace(/\s+/g, " ").trim().slice(0, 300);
  // An icon-only control: what else says what it is (a trash can's class, test id, tooltip, picture).
  let hint = "";
  let inRow = false;
  let inDialog = false;
  let around = "";
  if (!/[\p{L}\p{N}]/u.test(nameOf(e))) {
    const parts: string[] = [];
    const glyphs = (e.textContent ?? "").trim();
    if (/[\u{1F5D1}\u{1F6AE}]/u.test(glyphs)) parts.push("trash");
    if (/[\u2715\u2716\u00D7\u274C\u2A2F\u2717\u2718]/u.test(glyphs)) parts.push("x");
    const attrs = (x: Element) => {
      for (const a of ["title", "data-testid", "data-test", "data-qa", "data-cy", "data-action", "data-icon", "id", "name", "class", "aria-label", "alt", "href", "xlink:href"]) {
        const v = x.getAttribute(a);
        if (!v) continue;
        // A picture's file name only, never its whole address.
        parts.push(a === "href" || a === "xlink:href" ? (x.tagName.toLowerCase() === "use" ? v : "") : v);
      }
      if (x.tagName === "IMG") parts.push(((x as HTMLImageElement).getAttribute("src") ?? "").split(/[?#]/)[0]!.split("/").pop() ?? "");
    };
    attrs(e);
    for (const id of (e.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean)) parts.push(e.ownerDocument.getElementById(id)?.textContent ?? "");
    for (const x of [...e.querySelectorAll("*")].slice(0, 30)) {
      attrs(x);
      if (x.tagName.toLowerCase() === "title") parts.push(x.textContent ?? "");
    }
    hint = parts.filter(Boolean).join(" ").replace(/\s+/g, " ").trim().slice(0, 400);
    const ROW = /(^|[\s_-])(card|row|item|entry|record|chip|tile)([\s_-]|$)/i;
    const COVER = /(^|[\s_-])(modal|dialog|drawer|popover|popup|toast|snackbar|alert|banner|notice|notification|overlay|sheet|tooltip)([\s_-]|$)/i;
    let row: Element | null = null;
    for (let x = e.parentElement, i = 0; x && i < 10; x = x.parentElement, i++) {
      const cls = x.getAttribute("class") ?? "";
      if (!inDialog && (x.matches("dialog, [role=dialog], [role=alertdialog], [aria-modal=true], [role=alert], [role=status]") || COVER.test(cls))) inDialog = true;
      if (!row && (x.matches("li, tr, [role=row], [role=listitem], [role=gridcell], [role=article], article") || ROW.test(cls))) row = x;
    }
    inRow = Boolean(row);
    around = row ? (row.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 200) : "";
  }
  return {
    hint,
    inRow,
    inDialog,
    around,
    testid: e.getAttribute("data-testid") || e.getAttribute("data-test") || e.getAttribute("data-qa") || "",
    text: ((e as HTMLElement).innerText ?? e.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 80),
    words,
    kind: typing ? "typing" : "control",
    name: nameOf(e),
    href: e.closest("a[href]")?.getAttribute("href") ?? "",
    submitter: typing ? nameOf(def) : "",
    submits: Boolean(form) && (typing ? e.tagName === "INPUT" : isSubmit(e)),
    formKey: form ? `${e.ownerDocument.URL.split("#")[0]}|${[...e.ownerDocument.forms].indexOf(form)}|${form.id}|${form.getAttribute("action") ?? ""}` : "",
    dialog: dialogWords.length <= 300 ? dialogWords : "",
    consentLayer,
    message,
    ...(details ? { details } : {}),
    ...(signIn ? { notASend: true } : {}),
    doc: e.ownerDocument.URL,
    label,
  };
}

/** Runs in the page: the fields of an element's form the browser won't send as they are, with what it says about each. */
function unsent(e: Element | null): string[] {
  const form = (e as HTMLInputElement | null)?.form;
  if (!form) return [];
  return [...form.elements]
    .filter((x) => (x as HTMLInputElement).willValidate && !(x as HTMLInputElement).validity.valid)
    .slice(0, 6)
    .map((x) => {
      const f = x as HTMLInputElement;
      const label = (f.labels?.[0]?.textContent || f.getAttribute("aria-label") || f.placeholder || f.name || f.type).replace(/\s+/g, " ").trim().slice(0, 40);
      return `${label} (${f.validationMessage || "not valid"})`;
    });
}

/**
 * Runs in the page, self-contained: the words an element draws (its text, leaving out what isn't drawn:
 * screen-reader-only text clipped to nothing, hidden parts), run together.
 */
export function drawnWords(el: Element): string {
  const drawn = (e: Element) => {
    const r = e.getBoundingClientRect();
    const st = getComputedStyle(e);
    return r.width > 1 && r.height > 1 && st.visibility !== "hidden" && st.display !== "none" && !/rect\(\s*0(px)?[\s,]+0(px)?[\s,]+0(px)?[\s,]+0(px)?\s*\)/.test(st.clip);
  };
  const parts: string[] = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    let ok = true;
    for (let p = t.parentElement; p && ok; p = p === el ? null : p.parentElement) if (!drawn(p)) ok = false;
    if (ok && t.textContent) parts.push(t.textContent);
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

/**
 * A control's drawn words when they share no word with its name ("Pay now" drawn on a button named
 * "Cancel order", "Buy gift card" on "btn_purchase_label"), clipped to 60; nothing when they agree, when
 * it draws no words (an icon), or the name only adds to them. Code-style joins in the name read as spaces.
 */
export function shownBeside(name: string, shows: string): string | undefined {
  const wordsOf = (t: string) => new Set((t.replace(/[_.]+/g, " ").replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []));
  const x = wordsOf(name);
  const y = wordsOf(shows);
  if (!x.size || !y.size || shows.length > 120) return undefined;
  for (const w of x) if (y.has(w)) return undefined;
  return shows.slice(0, 60);
}

/** A lying label on a local page (visibleWordsAllow): its visible words, read by every rule, are what is pressed. */
function visibleAllows(info: Inspected, ctx: ActContext): boolean {
  if (!ctx.localAsk || ctx.visitor || ctx.notOwned || !info.text) return false;
  // The control's own frame must be a local address too, as in localAskAllows.
  if (info.doc && /^https?:/.test(info.doc) && !localShopHost(info.doc)) return false;
  return visibleWordsAllow({ name: info.name, text: info.text, top: ctx.page.url(), goal: ctx.localAsk.goal, visibleOk: (w) => !refusedPress(w, ctx, info.doc) });
}

/** Why pressing a control, read in the page, isn't allowed: its words, the dialog it would say yes to, or where it leads. */
function refusedControl(info: Inspected, ctx: ActContext, base: string, sendCode = false): { why: string; /** Only because it's a link to another site: nothing was sent. */ off?: true } | undefined {
  // A "send code" button the send-code rule let through isn't refused for its words again.
  const own = sendCode ? undefined : refusedPress(info.name, ctx, info.doc, info.dialog) ?? (ctx.visitor ? refusedSignedOut(info.name) : undefined);
  if (own && !visibleAllows(info, ctx) && !contentLink(info)) return { why: own };
  const offsite = sendCode ? undefined : offsiteSendWhy({ name: info.name, top: ctx.page.url(), frameUrl: info.doc, href: info.href, submits: info.submits, ...(info.details ? { details: info.details } : {}), ...(info.notASend ? { notASend: true } : {}), ...(ctx.ownedHost ? { ownedHost: true } : {}) });
  if (offsite) return { why: ctx.mask(offsite) };
  // An icon-only control is read by what marks it: a trash can with no name is still a delete button.
  // A test's After may press one for what its setup made, named in its row or its dialog.
  const unnamed = sendCode || !info.hint ? undefined : unnamedWhy(info.hint, info);
  const iconForGoal = Boolean(unnamed?.removing && ctx.goalRemove && !ctx.visitor && !ctx.notOwned && goalRemoveIcon(ctx.goalRemove.asks, `${info.around} ${info.dialog}`));
  if (unnamed && !(unnamed.removing && (removeAllowed("delete", ctx.mayRemove, `${info.around} ${info.dialog}`) || iconForGoal || Boolean(ctx.localAsk && !ctx.visitor && !ctx.notOwned && localAskAllows("delete", { top: ctx.page.url(), ...(info.doc ? { frameUrl: info.doc } : {}), goal: ctx.localAsk.goal }))))) return { why: ctx.mask(unnamed.why) };
  if (unnamed && iconForGoal && ctx.goalRemove && !ctx.goalRemove.used && !removeAllowed("delete", ctx.mayRemove, `${info.around} ${info.dialog}`)) ctx.goalRemove.used = "an unnamed delete icon";
  if (info.message) return { why: `"${ctx.mask(info.name.slice(0, 40))}" wasn't pressed: it would send a message (${ctx.mask(info.message)})` };
  const dialogForGoal = Boolean(info.dialog && CONFIRMS.test(info.name) && ctx.goalRemove && !ctx.visitor && !ctx.notOwned && goalRemoveConfirm(info.dialog, ctx.goalRemove.asks));
  const dialogWhy = info.dialog && CONFIRMS.test(info.name) && !dialogForGoal && !(ctx.localAsk && !ctx.visitor && !ctx.notOwned && localAskAllows(info.dialog, { top: ctx.page.url(), ...(info.doc ? { frameUrl: info.doc } : {}), goal: ctx.localAsk.goal })) ? deniedWhy(info.dialog) : undefined;
  if (dialogForGoal && deniedWhy(info.dialog) && ctx.goalRemove && !ctx.goalRemove.used) ctx.goalRemove.used = squash(info.name).slice(0, 60);
  if (dialogWhy) return { why: `"${info.name.slice(0, 40)}" wasn't pressed: it says yes to a dialog where ${dialogWhy}` };
  // An element of an embedded page is pressed only when that page is of the test's site.
  if (info.doc && /^https?:/.test(info.doc) && !siteOk(info.doc, ctx)) return { why: `"${ctx.mask(info.name.slice(0, 40))}" wasn't pressed: it's inside an embedded page of another site (${hostOf(info.doc, base)})` };
  const from = /^https?:/.test(info.doc) ? info.doc : base;
  if (info.href && !/^(#|javascript:)/i.test(info.href) && !siteOk(new URL(info.href, from).href, ctx)) return { why: `'${ctx.mask(info.name.slice(0, 60))}' ${leadsOff(new URL(info.href, from).href, from)}`, off: true };
  return undefined;
}

/**
 * A visitor's test on a big site meets adverts and links out everywhere: a link to another site that
 * was read before it was pressed (so nothing was sent) is an action that didn't work, and the AI picks
 * another. Anywhere else, and for whatever got as far as leaving, the step ends blocked.
 */
const offLinkOutcome = (stop: { why: string; off?: true }, ctx: ActContext, label: string, key = ""): Outcome =>
  ctx.visitor && stop.off ? { error: `didn't click: ${stop.why.replace(/ \(add --allow-host [^)]*\)$/, "")}, maybe an advert: choose a link of this site`, label } : { blocked: key ? `${key} on the focused control: ${stop.why}` : stop.why, label };

/** "leads off the site, to www.iana.org (add --allow-host www.iana.org to allow it)". */
function leadsOff(to: string, base: string): string {
  const host = hostOf(to, base);
  return `leads off the site, to ${host} (add --allow-host ${hostnameOf(to, base)} to allow it)`;
}

/** Roles a person sets by clicking their label as well as themselves. */
const TOGGLES = new Set(["checkbox", "radio", "switch"]);

/**
 * A checkbox, radio or switch that can't be clicked itself (drawn hidden, or under its own styling),
 * clicked through its label, as a person does: the label's words are read in the page and refused by
 * the same rules first. Measured: the box must change, or it is an error. "none": it has no label.
 */
async function viaLabel(ctx: ActContext, el: Locator, label: string): Promise<Outcome | "none" | undefined> {
  const handle = await el.evaluateHandle((e) => (e as HTMLInputElement).labels?.[0] ?? e.closest("label"), undefined).catch(() => undefined);
  const lab = handle?.asElement() as ElementHandle<Element> | null | undefined;
  if (!lab) return "none";
  const info = await lab.evaluate(inspect);
  const refused = refusedOwn(info.name, ctx, info.doc) ?? refusedOwn(info.words, ctx, info.doc) ?? (ctx.visitor ? (refusedSignedOut(info.name) ?? refusedSignedOut(info.words)) : undefined);
  if (refused) return { blocked: `its label ${refused}`, label };
  const stop = refusedControl(info, ctx, ctx.page.url());
  if (stop) return offLinkOutcome(stop, ctx, label);
  // A link or a button inside the label is what a click on it may press: each is read and refused
  // by the same rules first, and one that leads somewhere means the label isn't clicked at all.
  const inner = await lab.evaluateHandle((l) => [...l.querySelectorAll("a[href], button, [role=link], [role=button]")].filter((x) => !x.contains(l)));
  const parts = await inner.evaluate((xs) => xs.length).catch(() => 0);
  for (let k = 0; k < parts; k++) {
    const part = (await inner.evaluateHandle((xs, i) => xs[i]!, k)).asElement() as ElementHandle<Element> | null;
    if (!part) continue;
    const pi = await part.evaluate(inspect);
    const no = refusedControl(pi, ctx, ctx.page.url());
    if (no) return offLinkOutcome(no, ctx, label);
    if (pi.href && !/^(#|javascript:)/i.test(pi.href)) return { error: `didn't click: its label holds a link ('${ctx.mask(pi.name.slice(0, 60))}'), which a click on the label would follow`, label, kind: "other" };
  }
  const before = await el.isChecked({ timeout: 1000 }).catch(() => undefined);
  await lab.click({ trial: true, timeout: 2500 });
  await lab.click({ timeout: ACTION_MS });
  await ctx.page.waitForTimeout(150);
  const after = await el.isChecked({ timeout: 1000 }).catch(() => undefined);
  // Measured: the box changed. Going somewhere else is not the box changing.
  if (before === undefined || after === before) return { error: "didn't click: the checkbox didn't change when its label was clicked", label, kind: "other" };
  return undefined;
}

/**
 * The presses that aren't a plain click, on an element that passed the click's rules. check and
 * uncheck are for a checkbox, radio or switch, and do nothing when it already is so; a hidden styled
 * one is set through its label (read and refused first, as for a click). Measured: the box changed.
 */
async function otherPress(ctx: ActContext, el: Locator, verb: "dblclick" | "rightclick" | "check" | "uncheck" | "long_press", role: string, label: string, how: { mods?: Modifier[]; ms?: number } = {}): Promise<Outcome | undefined> {
  const held = how.mods?.length ? { modifiers: [...how.mods] } : {};
  if (verb === "dblclick") {
    await el.dblclick({ trial: true, timeout: 2500, ...held }).catch(() => el.scrollIntoViewIfNeeded({ timeout: 1000 }).catch(() => {}));
    await el.dblclick({ timeout: ACTION_MS, ...held });
    return undefined;
  }
  if (verb === "rightclick") {
    await el.click({ button: "right", trial: true, timeout: 2500, ...held }).catch(() => el.scrollIntoViewIfNeeded({ timeout: 1000 }).catch(() => {}));
    await el.click({ button: "right", timeout: ACTION_MS, ...held });
    return undefined;
  }
  if (verb === "long_press") {
    // As a real pointer does it: the pointer goes to it, down, held, then up where it went down.
    await el.click({ trial: true, timeout: 2500 }).catch(() => el.scrollIntoViewIfNeeded({ timeout: 1000 }).catch(() => {}));
    await el.click({ delay: holdMs(how.ms), timeout: ACTION_MS + holdMs(how.ms) });
    return undefined;
  }
  const want = verb === "check";
  const now = await el.isChecked({ timeout: 2000 }).catch(() => undefined);
  if (now === undefined || !TOGGLES.has(role)) return { error: `didn't ${verb}: it isn't a checkbox, radio or switch; click it instead`, label, kind: "other" };
  if (now === want) return undefined;
  if (!want && role === "radio") return { error: "didn't uncheck: a radio button is unchecked by checking another of its group", label, kind: "other" };
  // A box whose change takes the page elsewhere (a filter that reloads) has done its work when it went.
  const was = ctx.page.url();
  const went = () => ctx.page.url() !== was;
  try {
    await el.setChecked(want, { timeout: 2500 });
  } catch (error) {
    if (went()) return undefined;
    const said = error instanceof Error ? error.message : String(error);
    if (!/intercepts pointer events|not visible|outside of the viewport|did not change its state/.test(said)) throw error;
    const through = await viaLabel(ctx, el, label);
    if (through === "none") throw error;
    if (through && !("error" in through && went())) return through;
  }
  if (went()) return undefined;
  return (await el.isChecked({ timeout: 1000 }).catch(() => undefined)) === want ? undefined : { error: `didn't ${verb}: the box didn't change`, label, kind: "other" };
}

/** Runs in the page: scrolls the element, or the nearest box around it that scrolls, by most of its height. "end": it is already at its end. */
/** Runs in the page: the box around this element that scrolls, or null. Self-contained. */
function scrollerOf(e: Element): Element | null {
  for (let x: Element | null = e; x && x !== x.ownerDocument.documentElement && x !== x.ownerDocument.body; x = x.parentElement) {
    const style = getComputedStyle(x);
    if (/(auto|scroll|overlay)/.test(style.overflowY) && x.scrollHeight > x.clientHeight + 1) return x;
  }
  return null;
}

function scrollBox(e: Element, dir: number): "moved" | "end" | "none" {
  for (let x: Element | null = e; x && x !== x.ownerDocument.documentElement && x !== x.ownerDocument.body; x = x.parentElement) {
    const style = getComputedStyle(x);
    if (!/(auto|scroll|overlay)/.test(style.overflowY) || x.scrollHeight <= x.clientHeight + 1) continue;
    const top = x.scrollTop;
    x.scrollBy({ top: dir * Math.max(40, x.clientHeight * 0.8), behavior: "instant" as ScrollBehavior });
    return x.scrollTop === top ? "end" : "moved";
  }
  return "none";
}

/**
 * Does one action, already resolved to an element by role and name (a ref from the latest snapshot,
 * or a saved test's target). Blocked: a safety stop. Error: it was tried and failed; the step goes on.
 */
/** Words that say a cover is a cookie or consent bar. */
const CONSENT_WORDS = /\b(cookies?|consent|privacy (choices|settings|preferences))\b/i;
/** How many times the tester answered a cookie bar itself, per run. */
const consentAnswered = new WeakMap<ActContext, number>();

export async function act(ctx: ActContext, action: Exclude<Action, { type: "done" } | { type: "stuck" }> | CachedAction, target?: Target & { ref?: string }, to?: Target & { ref?: string }): Promise<Outcome> {
  const requests = watchRequests(ctx.page, ctx.tabs);
  try {
    const out = await actOnce(ctx, action, target, requests.settle, to);
    const taken = recorded.get(ctx);
    recorded.delete(ctx);
    if ("done" in out) return taken && !out.record ? { ...out, record: taken } : out;
    // A guide's stop keeps the record of the control it stopped before (stopShown).
    if ("blocked" in out && out.record) return out;
    if (taken?.shot) ctx.photos?.drop(taken.shot);
    return out;
  } finally {
    requests.stop();
  }
}

/**
 * A saved control's name as the page's accessibility tree reads it now (as a look reads names): the saved
 * target with that name, or as it was when none is read.
 */
async function nameNow(el: Locator, t: Target): Promise<Target> {
  const tree = await el.ariaSnapshot({ timeout: 2000 }).catch(() => "");
  const m = /^- [\w-]+ "((?:[^"\\]|\\.)*)"/.exec(tree);
  const name = m ? m[1]!.replace(/\\(.)/g, "$1") : "";
  return name && name !== t.name ? { ...t, name } : t;
}

/** This action's record, once taken (takeRecord): act puts it on the outcome when the action worked. */
const recorded = new WeakMap<ActContext, ActionRecord>();

/**
 * Takes this action's record (record.ts recordAction), just before the press, when the run keeps
 * records. The target's name and the value come masked; a value is only ever the placeholder the run
 * shows, a secret's never.
 */
async function takeRecord(ctx: ActContext, el: Locator | ElementHandle<Element> | undefined, what: Pick<ActionRecord, "kind" | "target" | "value">, url?: string): Promise<void> {
  if (!ctx.photos) return;
  const masked = { ...what, ...(what.target ? { target: { role: what.target.role, name: ctx.mask(what.target.name) } } : {}), ...(what.value !== undefined ? { value: ctx.mask(what.value) } : {}) };
  const taken = await recordAction(ctx.page, el, masked, { mask: ctx.mask, photos: ctx.photos, ...(url ? { url } : {}) });
  // Taken again for the same action (tried once more after a cookie bar was answered): the earlier photo goes.
  const earlier = recorded.get(ctx)?.shot;
  if (earlier && earlier !== taken.shot) ctx.photos.drop(earlier);
  recorded.set(ctx, taken);
}

/**
 * The value a record shows for a typed value: its placeholder as written ("{admin.email}"); for a
 * password box or a secure field (a card, a code) with none, its kind ("{password}", "{secret}");
 * else the plain words typed (a made-up or given value, masked later).
 */
export function recordValue(raw: string, field: { password: boolean; secure: boolean }): string {
  if (placeholderNames(raw).length) return raw;
  if (field.password) return "{password}";
  if (field.secure) return "{secret}";
  return raw;
}

/** Runs in the page: whether a field is a secure one by its kind (maskshot.ts SECURE_FIELDS), painted over in every photo. */
const SECURE_SELECTOR = SECURE_FIELDS.join(", ");

/**
 * The value rules a typed value meets, for fill and type alike: "auto" made up to fit the field (never
 * a password, a card or an ID), words nobody gave labelled made up, a password from a --var only (and
 * never in a visitor's test), and a secret-shaped value nobody gave refused. The value to type, or why not.
 */
async function valueToType<E extends { value: string; madeUp?: true }>(ctx: ActContext, el: Locator, entry: E, fieldName: string): Promise<{ entry: E; facts?: Awaited<ReturnType<typeof fieldFacts>> } | { error: string; needs?: string }> {
  const { mask } = ctx;
  let facts: Awaited<ReturnType<typeof fieldFacts>> | undefined;
  if (AUTO.test(entry.value)) {
    facts = await el.evaluate(fieldFacts, undefined, { timeout: 3000 });
    const made = refusedMadeUp(facts, { ...ctx.values.madeUp, varNames: Object.keys(ctx.values.vars) }) ?? madeUpValue(facts);
    const field = mask(facts.label || fieldName);
    if ("cannot" in made && "given" in made) return { error: `didn't make up a value: '${field}' takes ${made.cannot}: type {${made.varName}}` };
    if ("cannot" in made) return { error: `didn't make up a value: '${field}' needs ${made.cannot}, which is only typed from --var ${made.varName}`, needs: made.varName };
    entry = { ...entry, value: made.value, madeUp: true };
  } else if (!entry.madeUp && ctx.values.fromPerson !== undefined && !usesPlaceholder(entry.value) && !saidBy(entry.value, ctx.values.fromPerson) && !wordsGivenBy(entry.value, ctx.values.fromPerson)) {
    // Typed words the person never gave, nor a --var: the AI made them up (in the plan or as it
    // acted), and it says so, as "auto" does.
    entry = { ...entry, madeUp: true };
  }
  return { entry, ...(facts ? { facts } : {}) };
}

/** A saved click's stop marks (CachedAction stop, sends), kept as it is acted on: a guide's stop is never pressed. */
const savedStopOf = (action: object): { stop?: true; sends?: true } =>
  "stop" in action && action.stop === true ? { stop: true, ...("sends" in action && action.sends === true ? { sends: true as const } : {}) } : {};

async function actOnce(ctx: ActContext, action: Exclude<Action, { type: "done" } | { type: "stuck" }> | CachedAction, target: (Target & { ref?: string }) | undefined, settle: () => Promise<number>, to?: Target & { ref?: string }): Promise<Outcome> {
  const { page, mask } = ctx;
  // A hover named by words (no number in the look): saved as the plain words it is, an item.
  const hoverBy = target ? undefined : hoverWords(action);
  let cached: CachedAction =
    hoverBy ? { type: "hover", target: { role: "item", name: hoverBy, nth: 0, of: 1 } }
    : action.type === "click" || action.type === "hover" || action.type === "dblclick" || action.type === "rightclick" || action.type === "check" || action.type === "uncheck" ? ({ type: action.type, target: plain(target ?? (action as { target: Target }).target), ...((action.type === "click" || action.type === "dblclick" || action.type === "rightclick") && action.mods?.length ? { mods: [...action.mods] } : {}), ...(action.type === "dblclick" && typeof action.text === "string" && action.text.trim() ? { text: action.text.trim() } : {}), ...savedStopOf(action) } as CachedAction)
    : action.type === "long_press" ? { type: "long_press", target: plain(target ?? (action as { target: Target }).target), ms: holdMs(action.ms) }
    : action.type === "fill" || action.type === "select" ? { type: action.type, target: plain(target ?? (action as { target: Target }).target), value: action.value, ...("madeUp" in action && action.madeUp ? { madeUp: true as const } : {}) }
    : action.type === "type" ? { type: "type", value: action.value, ...("into" in action && action.into ? { into: action.into } : {}), ...("madeUp" in action && action.madeUp ? { madeUp: true as const } : {}) }
    : action.type === "press" ? { type: "press", key: action.key }
    : action.type === "scroll" ? { type: "scroll", direction: action.direction === "up" ? "up" : "down", ...(target || ("target" in action && action.target) ? { target: plain(target ?? (action as { target: Target }).target) } : {}) }
    : action.type === "navigate" ? { type: "navigate", url: usesPlaceholder(action.url) ? action.url : navigateToSave(action.url, ctx.start) }
    : action.type === "back" ? { type: "back" }
    : action.type === "scroll_to" ? { type: "scroll_to", text: String(action.text ?? ""), ...(target || ("target" in action && action.target) ? { target: plain(target ?? (action as { target: Target }).target) } : {}) }
    // The widget verbs, saved with their element (and, for drag, where it was dropped).
    : action.type === "upload" || action.type === "drag_at" || action.type === "slide" ? { type: action.type, target: plain(target ?? (action as { target: Target }).target), value: String(action.value ?? "") }
    : action.type === "drag" ? dragOf(action, target, to)
    : action.type === "download" ? { type: "download", target: plain(target ?? (action as { target: Target }).target) }
    : action.type === "switch_tab" ? { type: "switch_tab", value: String(action.value ?? "").trim() }
    : action.type === "click_at" ? ("name" in action ? { ...action, x: Number(action.x), y: Number(action.y), name: String(action.name ?? "") } : { type: "click_at", x: Number(action.x), y: Number(action.y), name: "", what: String(action.what ?? ""), ...pointPressOf(action) })
    : { type: "wait", ms: Math.max(0, Math.min(5000, Number((action as { ms?: number }).ms) || 0)) };
  let label = labelOf(cached, mask);
  /** The element whose form may be left unsent by this action: read again once it has settled. */
  let unsentFields: (() => Promise<string[]>) | undefined;
  /** The form this action's field or control is in (Outcome.form): a click on a form's submit control counts as its save (intent.ts). */
  let formAt: { key: string; submits: boolean } | undefined;
  /** The element acted on, once found: read again for what covers it when the action fails. */
  let el: Locator | undefined;
  /**
   * The element: the one the actor named by number in the latest look, itself (live); or a saved
   * test's target found again by the rules it was saved under.
   */
  const find = async (): Promise<{ el: Locator; live: boolean; by?: "testid" | "address" } | { error: string; kind: ErrorKind }> => {
    const t = target ?? (cached as { target: Target }).target;
    if (target?.ref) {
      const r = await locateLive(page, target.ref);
      if ("el" in r) return { el: r.el, live: true };
      // Drawn again since the look: the same role and name, when it was and is the only one.
      const again = await refind(page, target);
      return again ? { el: again, live: true } : { error: r.missing, kind: "stale" };
    }
    const r = await locateSaved(page, t, ctx.rules, ctx.savedOrigin ? { savedOrigin: ctx.savedOrigin, start: ctx.start } : undefined);
    return "el" in r ? { el: r.el, live: false, ...(r.by ? { by: r.by } : {}) } : { error: `can't find it: ${r.missing}`, kind: r.ambiguous ? "other" : "stale" };
  };
  /** How long the page took to answer, for the "slow" friction. */
  let settledMs = 0;
  /** What the action found out, said to the actor after it ("a file downloaded: …", "the slider is at 40"). */
  let said: string | undefined;
  /** A drag measured to have landed where it was dropped. */
  let landed = false;
  /** Words this action selected: whether the selection changed to them. */
  let selected: "new" | "same" | undefined;
  /**
   * A press the deny list refused, or a guide's saved stop: blocked. In a guide's run (stopShown) it first gets
   * its record, its box and photo, read on the element found (it is never pressed), so the guide shows what it
   * stopped before, by the name it has now; and the press as a replay finds it again, marked as a stop.
   */
  const stopAt = async (why: string, found?: { el: Locator; live: boolean; by?: "testid" | "address" }): Promise<Outcome> => {
    if (!ctx.stopShown || !ctx.photos || !("target" in cached)) return { blocked: why, label };
    const t = (cached as { target: Target }).target;
    const at = found ?? (await find().then((f) => ("el" in f ? f : undefined)).catch(() => undefined));
    const named = at?.by ? await nameNow(at.el, t) : t;
    if (at) await takeRecord(ctx, at.el, { kind: "click", target: { role: named.role, name: named.name } }).catch(() => {});
    const shown = recorded.get(ctx);
    recorded.delete(ctx);
    if (!shown || !at) return { blocked: why, label };
    const info = at.live ? await at.el.evaluate(inspect, undefined, { timeout: 3000 }).catch(() => undefined) : undefined;
    const kept = info ? await savedIdentity(page, at.el, t, info, mask).catch(() => t) : t;
    return { blocked: why, label, record: shown, stop: { type: "click", target: kept, stop: true, ...(why.includes(FORM_SEND) ? { sends: true as const } : {}) } };
  };
  // The checkout's mode, read once before anything in this action is inspected.
  if (ctx.pay) {
    ctx.pay.armed = false;
    ctx.pay.now = await payModeOf(page).catch(() => undefined);
  }
  // This action's record (read once its element is found) and, on a local address, the checkout's mode for a press.
  ctx.record = undefined;
  if (ctx.localAsk) ctx.localAsk.used = undefined;
  if (ctx.goalRemove) ctx.goalRemove.used = undefined;
  if (ctx.localShop) {
    ctx.localShop.used = undefined;
    ctx.localShop.now = undefined;
    const presses = ["click", "dblclick", "check", "uncheck", "press", "long_press"].includes(cached.type);
    if (presses && !ctx.pay && !ctx.visitor && localShopHost(page.url())) ctx.localShop.now = await payModeOf(page).catch(() => undefined);
  }
  // Nothing is ever typed on a sign-in provider's own page (Google, Microsoft, Apple, GitHub).
  if ((cached.type === "fill" || cached.type === "type" || cached.type === "select" || (cached.type === "press" && cached.key === "Enter")) && onProvider(page.url(), ctx.providerHosts)) {
    return { blocked: `nothing is typed on ${hostOf(page.url(), ctx.start)}, a sign-in provider's page: sign in there by hand once (npx contextmachines test --setup --by-hand --as <account>), or use the provider's test mode`, label };
  }
  try {
    switch (cached.type) {
      case "click":
      case "dblclick":
      case "rightclick":
      case "check":
      case "uncheck":
      case "long_press": {
        // A double-click, a right-click and check/uncheck meet every rule a click does, below; a long press too.
        const verb = cached.type;
        // A "send code / send link" button, in a run that signs in as a test account (never a visitor's).
        const sendCode = verb === "click" && Boolean(ctx.codeSends) && !ctx.visitor && sendCodeWords(cached.target.name);
        const pressName = cached.target.name;
        // A guide's saved stop: found and shown, never pressed, whatever the rules would let through here. Outside a
        // guide's own run (a suite, a plain test) it isn't even looked for, so no heal there can press it instead.
        if (cached.type === "click" && cached.stop) {
          // Refused as a form's send when it was saved (sends): read as one again, so the guide's stop says the same on replay.
          const why = irreversiblePress(pressName) ?? offsiteSendWhy({ name: pressName, top: page.url(), ...(cached.sends ? { submits: true } : {}), ...(ctx.ownedHost ? { ownedHost: true } : {}) }) ?? (cached.sends ? `"${squash(pressName).slice(0, 60)}" wasn't pressed: ${FORM_SEND}` : GUIDE_STOP);
          if (!ctx.stopShown) return { blocked: why, label };
          const at = await find();
          if ("error" in at) return { error: at.error, label, kind: at.kind };
          return stopAt(why, at);
        }
        const pressRefused = () => (sendCode ? undefined : refusedPress(pressName, ctx) ?? (ctx.visitor ? refusedSignedOut(pressName) : undefined));
        const refused = pressRefused();
        // Only money words: it may be a record's own title ("Fix payment bug"), read once it is found; else refused now.
        // A delete-only name on a local page may be a lying label (visibleAllows): read once it is found.
        // A long, title-like name with a delete-like word in it ("Wipe Was A Movie - Rust 1 hour, 50 minutes") may be a plain link to a page: read once it is found.
        if (refused && !moneyOnly(cached.target.name) && !(ctx.localAsk && localShopHost(page.url()) && removingOnly(cached.target.name)) && !(removingOnly(cached.target.name) && titleLike(cached.target.name))) return stopAt(refused);
        const found = await find();
        if ("error" in found) return { error: found.error, label, kind: found.kind };
        el = found.el;
        // A drawn box with no words: read by what it sits under and its row's words, by the deny rules, before anything else.
        /** A saved box found by its place: the element read here, which must still be the one at that place at the press. */
        let boxWas: ElementHandle<Element> | null = null;
        if (cached.target.role === "box") {
          if (!found.live) {
            boxWas = await el.elementHandle({ timeout: 2000 }).catch(() => null);
            if (!boxWas) return { error: "can't find it: it isn't on the page", label, kind: "stale" };
          }
          const boxWhy = await boxRefused(el, ctx);
          if (boxWhy) return { blocked: boxWhy, label };
        }
        // Its name now, read in the page: the element found may not be the one the name was saved for.
        const info = await el.evaluate(inspect, undefined, { timeout: 3000 });
        // The element the number named, if it says nothing like its name, isn't the one the actor read.
        if (found.live && !shareAWord(cached.target.name, info.words)) return { error: STALE, label, kind: "stale" };
        // A control whose drawn words say something else than its name (a lying or leaked label): said beside it, so the actor reads what it pressed.
        const drawn = shownBeside(cached.target.name, await el.evaluate(drawnWords, undefined, { timeout: 2000 }).catch(() => ""));
        if (drawn) label = `${label} (it shows "${mask(drawn)}")`;
        if (refused) {
          ctx.record = (await el.evaluate(recordOf, undefined, { timeout: 3000 }).catch(() => null)) ?? undefined;
          const again = pressRefused();
          if (again && !visibleAllows(info, ctx) && !contentLink(info)) return stopAt(again, found);
        }
        if (sendCode) {
          // Its name in the page must be the same words, then its host, its form and the count.
          const why = !sendCodeWords(info.name) ? refusedName(info.name) ?? `"${mask(info.name.slice(0, 40))}" wasn't pressed: its name isn't one of the "send code" words` : await codeSendRefused(ctx, await el.evaluate(codeFormFields, undefined, { timeout: 3000 }), info.name);
          if (why) return { blocked: why, label };
        }
        const stop = refusedControl(info, ctx, page.url(), sendCode);
        // A guide's run shows the press it stopped before (a form's Submit), as for a name the deny list refused.
        if (stop) return ctx.stopShown && !stop.off ? stopAt(stop.why, found) : offLinkOutcome(stop, ctx, label);
        // Only reopens the cookie choices, or says yes to a consent wall: not pressed, and the actor goes on (a "no", never the run's stop).
        const consent = ctx.aboutCookies ? undefined : (reopensConsent(info.name || cached.target.name) ?? acceptsConsent(info.name || cached.target.name, info.consentLayer ? "consent" : info.dialog));
        if (consent) {
          // The wall stays in the way after a yes refused: the tester answers it "no" itself (its own Reject or
          // "Necessary only", never accept), as for a press a cookie bar covers. A few times a run at most.
          if ((consentAnswered.get(ctx) ?? 0) < 3) {
            consentAnswered.set(ctx, (consentAnswered.get(ctx) ?? 0) + 1);
            const pressed = await rejectConsent(page, { waitMs: 500, goneMs: 4000 }).catch(() => undefined);
            if (pressed) return { error: mask(`${consent}; the tester answered the consent wall "no" itself instead (${pressed})`), label };
          }
          return { error: mask(consent), label };
        }
        // A checkbox says what it does in its label ("Subscribe to offers"), whatever its own name.
        if (TOGGLES.has(cached.target.role)) {
          const words = await el.evaluate((e) => [...((e as HTMLInputElement).labels ?? [])].map((l) => l.textContent ?? "").join(" ").replace(/\s+/g, " ").trim(), undefined, { timeout: 2000 }).catch(() => "");
          if (words && !ctx.record && refusedName(words)) ctx.record = (await el.evaluate(recordOf, undefined, { timeout: 3000 }).catch(() => null)) ?? undefined;
          const why = words ? (refusedOwn(words, ctx, info.doc) ?? (ctx.visitor ? refusedSignedOut(words) : undefined)) : undefined;
          if (why) return { blocked: `its label ${why}`, label };
        }
        // Saved as a replay will find it, read now: after the click it may be gone.
        if (found.live) cached = { ...cached, type: verb, target: await savedIdentity(page, el, cached.target, info, mask) } as CachedAction & { target: Target };
        // A final pay press is one plain click, and a double-click on a button that sends a form (a sign-in,
        // a code send) would send it twice: refused before the count, so nothing is used up or sent.
        // A long press ends in a click when let go, so it is refused where a double-click is; keys held for a click too.
        const held = "mods" in cached && cached.mods?.length ? cached.mods : undefined;
        if ((verb !== "click" || held) && (ctx.pay?.armed || ((verb === "dblclick" || verb === "long_press" || held) && (info.submits || sendCode)))) {
          const paying = Boolean(ctx.pay?.armed);
          if (ctx.pay) ctx.pay.armed = false;
          return { error: `"${mask(info.name.slice(0, 60))}" isn't one it presses with a ${held ? `${held.join("+")}-` : ""}${verb === "dblclick" ? "double-click" : verb === "rightclick" ? "right-click" : verb === "long_press" ? "long press" : verb}: ${paying ? "a payment is made with one plain click" : "a button that sends a form is pressed with one plain click"}, so use click`, label };
        }
        // The saved box's place may name another element by now (a toast or banner came earlier in the page): checked last, so what was read is what is pressed.
        if (boxWas) {
          const moved = await boxMoved(page, (cached as { target: Target }).target, el, boxWas);
          await boxWas.dispose().catch(() => {});
          if (moved) return { error: `can't find it: ${moved}`, label, kind: "stale" };
        }
        // Counted before the press of it: a payment is never tried twice.
        if (ctx.pay?.armed) ctx.pay.finalPresses.n++;
        if (verb !== "click") {
          // Words to select inside it (a word in an editor): selected, nothing pressed or sent.
          const words = cached.type === "dblclick" && cached.text ? cached.text : undefined;
          if (words) {
            const was = await selectionNow(el);
            const why = await selectWords(el, words);
            if (why) return { error: `didn't select: ${mask(why)}`, label, kind: "other" };
            ({ said, selected } = selectedSaid(words, was));
            break;
          }
          // Ticking a box is a click to a person reading a guide.
          if (verb === "check" || verb === "uncheck") await takeRecord(ctx, el, { kind: "click", target: found.by ? await nameNow(el, (cached as { target: Target }).target) : (cached as { target: Target }).target });
          const other = await otherPress(ctx, el, verb, (cached as { target: Target }).target.role, label, { ...(held ? { mods: held } : {}), ...(cached.type === "long_press" ? { ms: cached.ms } : {}) });
          if (other) return other;
          if (info.submits) {
            const pressed = el;
            unsentFields = () => pressed.evaluate(unsent, undefined, { timeout: 1000 });
          }
          break;
        }
        const clicked = el;
        // Found by its test id or address, not its name: its record says the name it has now (a guide's words).
        const clickedTarget = found.by ? await nameNow(el, cached.target) : cached.target;
        try {
          await pressClick(el, TOGGLES.has(cached.target.role) ? /not visible/ : undefined, held, () => takeRecord(ctx, clicked, { kind: "click", target: clickedTarget }));
        } catch (error) {
          // A styled checkbox (hidden, or under its own drawing) is clicked as a person clicks it:
          // through its label, whose words are read and refused first, as the box's own are.
          const said = error instanceof Error ? error.message : String(error);
          if (!TOGGLES.has(cached.target.role) || !/intercepts pointer events|not visible|outside of the viewport/.test(said)) throw error;
          const through = await viaLabel(ctx, el, label);
          if (through === "none") throw error;
          if (through) return through;
        }
        const pressed = el;
        if (info.submits) unsentFields = () => pressed.evaluate(unsent, undefined, { timeout: 1000 });
        if (info.formKey) formAt = { key: info.formKey, submits: info.kind === "control" && info.submits };
        break;
      }
      case "hover": {
        // Nothing is pressed, but nothing on the deny list is touched either: refused as a click would be.
        const refused = refusedName(cached.target.name) ?? (ctx.visitor ? refusedSignedOut(cached.target.name) : undefined);
        if (refused) return { blocked: refused.replace("wasn't pressed", "wasn't touched"), label };
        const byWords = hoverBy ? await shownWords(page, hoverBy) : undefined;
        if (byWords && "error" in byWords) return { error: byWords.error, label, kind: byWords.kind };
        const found = byWords ?? (await find());
        if ("error" in found) return { error: found.error, label, kind: found.kind };
        el = found.el;
        const info = await el.evaluate(inspect, undefined, { timeout: 3000 });
        if (found.live && !shareAWord(cached.target.name, info.words)) return { error: STALE, label, kind: "stale" };
        const stop = refusedControl(info, ctx, page.url());
        if (stop) return stop.off && ctx.visitor ? { error: `didn't hover: ${stop.why.replace(/ \(add --allow-host [^)]*\)$/, "")}, maybe an advert`, label } : { blocked: stop.why.replace("wasn't pressed", "wasn't touched"), label };
        if (found.live) cached = { type: "hover", target: await savedIdentity(page, el, cached.target, info, mask) };
        // Its middle, when nothing covers it there now, gets the pointer, as a person's hand: what the hover shows
        // may then cover that point (a caption over a picture), which is the hover working, not a miss. Anything
        // else (covered already, in a frame) is Playwright's own hover, which says what is in the way.
        const middle = await freeMiddle(el);
        if (middle) await page.mouse.move(middle.x, middle.y, { steps: 2 });
        else {
          await el.hover({ trial: true, timeout: 2500 });
          await el.hover({ timeout: ACTION_MS });
        }
        break;
      }
      case "fill":
      case "select": {
        const found = await find();
        if ("error" in found) return { error: found.error, label, kind: found.kind };
        el = found.el;
        const doc = await el.evaluate((e) => e.ownerDocument.URL, undefined, { timeout: 3000 }).catch(() => "");
        if (/^https?:/.test(doc) && !typeOk(doc, ctx)) return { blocked: `nothing was typed: the field is inside an embedded page of another site (${hostOf(doc, page.url())})`, label };
        // Nor in a sign-in provider's page embedded in this one, even on a host allowed for its popups.
        if (/^https?:/.test(doc) && onProvider(doc, ctx.providerHosts)) return { blocked: `nothing is typed on ${hostOf(doc, page.url())}, a sign-in provider's page`, label };
        const info = await el.evaluate(inspect, undefined, { timeout: 3000 }).catch(() => undefined);
        // In a visitor's test, a box to write a comment or a post in, by its name or its label, as for
        // type (in your own app, a form's "Comment" field is filled; its send button is refused when pressed).
        if (cached.type === "fill" && ctx.visitor) {
          const why = refusedField(`${cached.target.name} ${info?.label ?? ""}`, ctx.visitor);
          if (why) return { blocked: why, label };
        }
        if (found.live && info) cached = { ...cached, target: await savedIdentity(page, el, cached.target, info, mask) };
        if (info?.formKey) formAt = { key: info.formKey, submits: false };
        // "auto": a plainly made-up test value that meets what the field asks (a drop-down's option
        // is selected), never a password, a card or an ID. Words nobody gave are labelled made up.
        const given: Extract<CachedAction, { type: "fill" | "select" }> = cached;
        const v = given.type === "select" && !AUTO.test(given.value) ? { entry: given } : await valueToType(ctx, el, given, given.target.name);
        if ("error" in v) return { error: v.error, label, ...(v.needs ? { needs: v.needs } : {}) };
        const entry: Extract<CachedAction, { type: "fill" | "select" }> = "facts" in v && v.facts ? { type: v.facts.tag === "select" ? "select" : "fill", target: given.target, value: v.entry.value, madeUp: true } : v.entry;
        if (entry !== given) {
          cached = entry;
          label = labelOf(entry, mask);
        }
        const password = entry.type === "fill" && (await el.getAttribute("type", { timeout: 2000 }).catch(() => null)) === "password";
        if (password && ctx.visitor) return { blocked: "a password wasn't typed: a visitor's test stays signed out", label };
        // An account's value goes only to its own exact host (and ones the person said are theirs), before any code is made.
        const offHost = entry.type === "fill" ? accountHostRefused(ctx, entry.value, doc, page.url()) : undefined;
        if (offHost) return { blocked: offHost, label };
        const filmed = recordedValue(ctx.values, entry.value);
        if (filmed) return { error: filmed, label };
        // A code made now ({admin.totp}, {admin.email_code}): never cached, never guessed.
        const made = await freshFor(ctx.values, entry.value, exactHost(/^https?:/.test(doc) ? doc : page.url()) || undefined);
        if ("blocked" in made) return { blocked: made.blocked, label };
        // Checked again now: making a code may have waited (a person, an inbox), and the page may have moved on.
        const movedOff = entry.type === "fill" ? await hostNow(ctx, entry.value, el, page) : undefined;
        if (movedOff) return { blocked: movedOff, label };
        const shownBox = !password && placeholderNames(entry.value).some(isPasswordName) && !ctx.visitor && (await visibleTestPassword(el, page.url()));
        const typed = valueFor(entry.value, made.values, password, shownBox);
        if ("refused" in typed) return { error: `didn't type it: ${typed.refused}`, label, ...(password ? { needs: "password" } : {}) };
        if (shownBox) label = `${label} (${SHOWN_PASSWORD_NOTE})`;
        const field = el;
        // Taken before the cover's card can go up for a stored value: the photo is of the page.
        if (ctx.photos) {
          const secure = entry.type === "fill" && !password && (await field.evaluate((e, sel) => e.matches(sel), SECURE_SELECTOR, { timeout: 2000 }).catch(() => true));
          await takeRecord(ctx, field, { kind: entry.type, target: found.by ? await nameNow(field, entry.target) : entry.target, value: entry.type === "select" ? entry.value : recordValue(entry.value, { password: password || shownBox, secure }) });
        }
        if (entry.type === "fill") {
          if (ctx.beforeKey && !(await ctx.beforeKey(field))) return { error: KEY_REFUSED, label };
          const into = await enter(field, typed.value);
          // A password or any {name} value (an account's, a --var's: "never shown") is hidden in pictures too.
          if (password || placeholderNames(entry.value).length) ctx.secretFields?.add(into);
          noteTyped(ctx, entry.value, typed.value, password);
        }
        else await field.selectOption({ label: typed.value }, { timeout: ACTION_MS }).catch(() => field.selectOption(typed.value, { timeout: ACTION_MS }));
        break;
      }
      case "type": {
        // What has focus: on a replay, the field it was typed into, focused again; else the element
        // the look said had focus (named, so it is saved), or whatever has focus now.
        const entry: Extract<CachedAction, { type: "type" }> = cached;
        let live = false;
        /** The saved field was found by its test id or address: its record says the name it has now. */
        let intoBy = false;
        if (entry.into && !target?.ref) {
          const r = await locateSaved(page, entry.into, ctx.rules, ctx.savedOrigin ? { savedOrigin: ctx.savedOrigin, start: ctx.start } : undefined);
          if (!("el" in r)) return { error: `can't find the field it typed into: ${r.missing}`, label, kind: r.ambiguous ? "other" : "stale" };
          el = r.el;
          intoBy = Boolean(r.by);
          await el.focus({ timeout: 3000 });
        } else if (target?.ref) {
          const r = await locateLive(page, target.ref);
          if ("el" in r && (await r.el.evaluate(hasFocus, undefined, { timeout: 2000 }).catch(() => false))) {
            el = r.el;
            live = true;
          }
        }
        if (!el) {
          // Through shadow roots (the browser's own :focus); an embedded page's field has a number of its own.
          const focused = page.locator(":focus").last();
          if ((await focused.count().catch(() => 0)) === 0) return { error: "nothing that takes typing has focus: click the field first, or use fill", label };
          el = focused;
        }
        const info = await el.evaluate(inspect, undefined, { timeout: 3000 });
        if (info.kind === "frame") return { blocked: "nothing was typed: the focus is inside an embedded page of another site", label };
        if (info.formKey) formAt = { key: info.formKey, submits: false };
        // A field drawn on a canvas that has focus: typed into below, key by key.
        const drawnField = info.kind !== "typing" && (await el.evaluate((e) => e.tagName === "CANVAS", undefined, { timeout: 2000 }).catch(() => false));
        if (!drawnField && (info.kind !== "typing" || (await el.evaluate((e) => e.tagName === "SELECT", undefined, { timeout: 2000 }).catch(() => true)))) return { error: `nothing that takes typing has focus${info.name ? ` (it is on ${quoted(info.name, mask)})` : ""}: click the field first, or use fill`, label };
        if (/^https?:/.test(info.doc) && !typeOk(info.doc, ctx)) return { blocked: `nothing was typed: the field is inside an embedded page of another site (${hostOf(info.doc, page.url())})`, label };
        if (/^https?:/.test(info.doc) && onProvider(info.doc, ctx.providerHosts)) return { blocked: `nothing is typed on ${hostOf(info.doc, page.url())}, a sign-in provider's page`, label };
        // A field drawn on a canvas that has focus (its own key handler takes the keys, as a person types
        // into it): typed key by key. Never a {name} value or a password: a drawing can't be blacked out.
        if (drawnField) {
          const why = drawnTypeRefusal(entry.value);
          if (why) return { error: why, label };
          const refusedDrawn = refusedName(info.name) ?? (ctx.visitor ? refusedSignedOut(info.name) : undefined);
          if (refusedDrawn) return { blocked: refusedDrawn.replace("wasn't pressed", "wasn't typed into"), label };
          const filmedDrawn = recordedValue(ctx.values, entry.value);
          if (filmedDrawn) return { error: filmedDrawn, label };
          if (ctx.beforeKey && !(await ctx.beforeKey(el))) return { error: KEY_REFUSED, label };
          await el.pressSequentially(entry.value, { timeout: ACTION_MS });
          noteTyped(ctx, entry.value, entry.value, false);
          break;
        }
        // A box to write a comment or a post in is refused by its name, as its button would be.
        const refused = refusedName(info.name) ?? (ctx.visitor ? refusedSignedOut(info.name) : undefined);
        if (refused) return { blocked: refused.replace("wasn't pressed", "wasn't typed into"), label };
        // Named by its <label> or placeholder only ("Add a comment..."): refused all the same.
        const byLabel = refusedField(info.label, ctx.visitor);
        if (byLabel) return { blocked: byLabel, label };
        const into = live && target ? await savedIdentity(page, el, plain(target), info, mask) : entry.into;
        const v = await valueToType(ctx, el, { ...entry, ...(into ? { into } : {}) }, info.name);
        if ("error" in v) return { error: v.error, label, ...(v.needs ? { needs: v.needs } : {}) };
        cached = v.entry;
        label = labelOf(cached, mask);
        const password = (await el.getAttribute("type", { timeout: 2000 }).catch(() => null)) === "password";
        if (password && ctx.visitor) return { blocked: "a password wasn't typed: a visitor's test stays signed out", label };
        const offHost = accountHostRefused(ctx, v.entry.value, info.doc, page.url());
        if (offHost) return { blocked: offHost, label };
        const filmed = recordedValue(ctx.values, v.entry.value);
        if (filmed) return { error: filmed, label };
        const made = await freshFor(ctx.values, v.entry.value, exactHost(/^https?:/.test(info.doc) ? info.doc : page.url()) || undefined);
        if ("blocked" in made) return { blocked: made.blocked, label };
        const movedOff = await hostNow(ctx, v.entry.value, el, page);
        if (movedOff) return { blocked: movedOff, label };
        const shownBox = !password && placeholderNames(v.entry.value).some(isPasswordName) && !ctx.visitor && (await visibleTestPassword(el, page.url()));
        const typed = valueFor(v.entry.value, made.values, password, shownBox);
        if ("refused" in typed) return { error: `didn't type it: ${typed.refused}`, label, ...(password ? { needs: "password" } : {}) };
        // Typing into a field is a fill to a person reading a guide.
        if (ctx.photos) {
          const secure = !password && (await el.evaluate((e, sel) => e.matches(sel), SECURE_SELECTOR, { timeout: 2000 }).catch(() => true));
          const saidBox = into ?? (info.name ? { role: "textbox", name: info.name, nth: 0 } : undefined);
          const box = saidBox && intoBy ? await nameNow(el, saidBox) : saidBox;
          await takeRecord(ctx, el, { kind: "fill", ...(box ? { target: { role: box.role, name: box.name } } : {}), value: recordValue(v.entry.value, { password: password || shownBox, secure }) });
        }
        if (ctx.beforeKey && !(await ctx.beforeKey(el))) return { error: KEY_REFUSED, label };
        const typedInto = await enter(el, typed.value);
        if (password || placeholderNames(v.entry.value).length) ctx.secretFields?.add(typedInto);
        noteTyped(ctx, v.entry.value, typed.value, password);
        break;
      }
      case "press": {
        // Keys that select or format words (Shift+ArrowLeft, Control+B): some only while a text field or editor has focus.
        const edit = KEYS.test(cached.key) ? undefined : editKey(cached.key);
        if (!KEYS.test(cached.key) && !edit) return { error: `the key "${cached.key.slice(0, 20)}" isn't one it presses${reloadKey(cached.key) ? RELOAD_KEY_HINT : ""}`, label };
        if (edit?.typing) {
          const focusedInfo = await (await page.evaluateHandle(deepFocus)).evaluate(inspect);
          if (focusedInfo.kind !== "typing") return { error: `${cached.key} is pressed only in a text field or editor that has focus: click into it first`, label };
        }
        // A search shortcut goes to whatever has focus: read first. "/" in a text field would type a
        // slash; one in an embedded page of another site can't be read; a control on the deny list isn't
        // where keys go.
        if (SHORTCUTS.has(cached.key)) {
          const focused = await page.evaluateHandle(deepFocus);
          const info = await focused.evaluate(inspect);
          if (info.kind === "frame") return { blocked: `${cached.key} wasn't pressed: the focus is inside an embedded page, where it can't be read`, label };
          if (info.kind === "typing" && cached.key === "/") return { error: `"/" wasn't pressed: a text field has focus, where it would type a slash: use type to type into it`, label };
          if (info.kind === "control") {
            const why = refusedName(info.name) ?? (ctx.visitor ? refusedSignedOut(info.name) : undefined);
            if (why) return { blocked: `${cached.key} on the focused control: ${why}`, label };
          }
        }
        // Enter and Space press whatever has focus (reached with Tab, say): it's read first, as a click's
        // target is. Enter in a field submits its form: the button that would press is read too.
        if (cached.key === "Enter" || cached.key === "Space") {
          // Through shadow roots, and into an embedded page the page may read (same origin): one of
          // another site can't be read, so its button can't be, and Enter stays refused there.
          const focused = await page.evaluateHandle(deepFocus);
          const info = await focused.evaluate(inspect);
          if (info.kind === "frame") return { blocked: `${cached.key} wasn't pressed: the focus is inside an embedded page, where its button can't be read`, label };
          // As for a click: Enter on (or in the form of) a "send code" button.
          const sendWords = info.kind === "control" ? info.name : info.kind === "typing" && cached.key === "Enter" ? info.submitter : "";
          const sendCode = Boolean(ctx.codeSends) && !ctx.visitor && Boolean(sendWords) && sendCodeWords(sendWords);
          if (sendCode) {
            const why = await codeSendRefused(ctx, await focused.evaluate(codeFormFields), sendWords);
            if (why) return { blocked: `${cached.key} on the focused control: ${why}`, label };
          }
          if (info.kind === "control") {
            const stop = refusedControl(info, ctx, page.url(), sendCode);
            if (stop) return offLinkOutcome(stop, ctx, label, cached.key);
          }
          if (info.kind === "typing" && cached.key === "Enter") {
            const why = info.submitter && !sendCode ? (refusedPress(info.submitter, ctx, info.doc) ?? (ctx.visitor ? refusedSignedOut(info.submitter) : undefined)) : undefined;
            if (why) return { blocked: `Enter would submit a form whose button is ${why.replace(/ wasn't pressed/, "")}`, label };
            if (info.message) return { blocked: `Enter wasn't pressed: it would send a message (${mask(info.message)})`, label };
            const offsite = sendCode ? undefined : offsiteSendWhy({ name: info.submitter, top: page.url(), frameUrl: info.doc, submits: true, ...(info.details ? { details: info.details } : {}), ...(info.notASend ? { notASend: true } : {}), ...(ctx.ownedHost ? { ownedHost: true } : {}) });
            if (offsite) return { blocked: `Enter would submit a form whose button is ${mask(offsite).replace(/ wasn't pressed/, "")}`, label };
            // A field with no form may still post what it holds on Enter: one to write a comment in isn't pressed in.
            const field = refusedField(info.label, ctx.visitor);
            if (field) return { blocked: `Enter wasn't pressed in ${field.replace(" wasn't typed into:", ":")}`, label };
          }
          // The option a combobox has picked out (aria-activedescendant, or its list's selected one) is
          // what Enter or Space chooses: read and refused as a click on it would be.
          const chosen = (await focused.evaluateHandle((e) => {
            if (!e) return null;
            const d = (e as Element).ownerDocument;
            const id = (e as Element).getAttribute?.("aria-activedescendant");
            const active = id ? d.getElementById(id) : null;
            if (active) return active;
            const list = ((e as Element).getAttribute?.("aria-controls") || (e as Element).getAttribute?.("aria-owns") || "").split(/\s+/).filter(Boolean).map((x) => d.getElementById(x)).find(Boolean);
            return list?.querySelector("[aria-selected=true]") ?? null;
          })).asElement() as ElementHandle<Element> | null;
          if (chosen) {
            const ci = await chosen.evaluate(inspect);
            const stop = refusedControl(ci, ctx, page.url());
            if (stop) return offLinkOutcome({ ...stop, why: `${cached.key} wasn't pressed: ${stop.why.replace("wasn't pressed", "is the option it would choose")}` }, ctx, label);
          }
          if (info.submits && (info.kind === "control" || cached.key === "Enter")) unsentFields = () => focused.evaluate(unsent);
        }
        // The key goes to what has focus: its box, when it is an element on the page (not the page itself).
        if (ctx.photos) {
          const focus = (await page.evaluateHandle(deepFocus).catch(() => undefined))?.asElement() as ElementHandle<Element> | null | undefined;
          const at = focus && !(await focus.evaluate((e) => e === e.ownerDocument.body || e === e.ownerDocument.documentElement).catch(() => true)) ? focus : undefined;
          await takeRecord(ctx, at, { kind: "press", value: cached.key });
        }
        if (ctx.pay?.armed) ctx.pay.finalPresses.n++;
        await page.keyboard.press(cached.key === "Space" ? " " : (edit?.key ?? cached.key));
        break;
      }
      case "scroll": {
        if (!cached.target) {
          // The page, as ever; a page that can't move that way (an app whose body doesn't scroll, or
          // already at its end) has the biggest box on screen that can scrolled instead (a feed, a table).
          const way = await page.evaluate(scrollInsteadOfPage, cached.direction === "up" ? -1 : 1).catch(() => "page" as const);
          if (way === "box") said = "the page itself doesn't scroll that way: the biggest box on screen that does was scrolled (to find words further down it, scroll_to them)";
          else {
            // Our own: the wheel scrolls what is under the pointer (an open drawer, a panel the last
            // click left it over): held over the page itself first; no such spot, the page is scrolled directly.
            const spot = await page.evaluate(wheelSpot).catch(() => null);
            if (spot) {
              await page.mouse.move(spot.x, spot.y);
              await page.mouse.wheel(0, cached.direction === "up" ? -600 : 600);
            } else await page.evaluate((d) => (document.scrollingElement ?? document.documentElement).scrollBy({ top: d, behavior: "instant" as ScrollBehavior }), cached.direction === "up" ? -600 : 600).catch(() => {});
          }
          break;
        }
        // A box that scrolls by itself (a list, a panel): it, or the nearest box around it that scrolls.
        const found = await find();
        if ("error" in found) return { error: found.error, label, kind: found.kind };
        el = found.el;
        const info = await el.evaluate(inspect, undefined, { timeout: 3000 });
        if (found.live && cached.target.name && !shareAWord(cached.target.name, info.words)) return { error: STALE, label, kind: "stale" };
        if (found.live) cached = { ...cached, target: await savedIdentity(page, el, cached.target, info, mask) };
        const moved = await el.evaluate(scrollBox, cached.direction === "up" ? -1 : 1, { timeout: 3000 });
        if (moved === "none") return { error: "didn't scroll: neither it nor any box around it scrolls; scroll the page instead", label, kind: "other" };
        if (moved === "end") return { error: `didn't scroll: the box is already at its ${cached.direction === "up" ? "top" : "bottom"}`, label, kind: "other" };
        break;
      }
      case "back": {
        // The browser's Back. Where it lands is held to the site like any page (guardSite, then
        // the check below); a run's first page has no page of the site before it.
        const was = page.url();
        // A page a form was sent to is never sent again by going back to it: that load is stopped.
        let resent = false;
        const noResend = (route: Route) => {
          if (route.request().isNavigationRequest() && route.request().method() !== "GET") {
            resent = true;
            return route.abort("blockedbyclient");
          }
          return route.fallback();
        };
        await page.route("**/*", noResend);
        try {
          await page.goBack({ timeout: 20_000, waitUntil: "domcontentloaded" }).catch((error: unknown) => {
            if (!resent) throw error;
          });
        } finally {
          await page.unroute("**/*", noResend).catch(() => {});
        }
        if (resent) return { blocked: "Back wasn't done: the page before was a form's answer, and going back would send the form again", label };
        if (!/^https?:/.test(page.url())) {
          await page.goForward({ timeout: 20_000, waitUntil: "domcontentloaded" }).catch(() => {});
          return { error: "didn't go back: there's no page of this site before this one", label, kind: "other" };
        }
        if (page.url() === was) return { error: "didn't go back: there's no page before this one", label, kind: "other" };
        break;
      }
      case "click_at": {
        // A press at a point of the picture, for what is only drawn (a canvas, a chart, a map). What
        // is there is read first and meets every rule a click does; a control a person names is pressed
        // by its number, never by a point; nothing inside an embedded page is pressed by a point. The
        // words the AI says it sees drawn there meet the same deny rules (a canvas has no words to read).
        const vp = page.viewportSize() ?? { width: 1280, height: 800 };
        const x = Math.round(cached.x);
        const y = Math.round(cached.y);
        const replaying = "name" in action;
        const said = String(cached.what ?? "").replace(/\s+/g, " ").trim();
        // A run that may pay never presses at a point: a payment is one plain click on its button.
        if (ctx.pay) return { error: "didn't click at a point: in a run that may pay, everything is pressed by its number in the snapshot", label, kind: "other" };
        if (!replaying && !said) return { error: "click_at needs what: the words (or the picture) drawn at that point, as you see them", label, kind: "other" };
        if (replaying) {
          // A saved point is pressed again only on the same screen size, and only where words can be read
          // again: a point on a canvas with no words can't be checked, so it is asked afresh.
          if (!cached.name.trim()) return { error: "can't find it: what was pressed at that point has no words to check again", label, kind: "stale" };
          if (cached.vw !== vp.width || cached.vh !== vp.height) return { error: `can't find it: the point was saved on a ${cached.vw ?? "?"} × ${cached.vh ?? "?"} screen, this one is ${vp.width} × ${vp.height}`, label, kind: "stale" };
        }
        if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= vp.width || y >= vp.height) return { error: `didn't click: (${cached.x}, ${cached.y}) isn't on the screen (it is ${vp.width} × ${vp.height})`, label, kind: "other" };
        const there = await page.evaluateHandle(atPoint, [x, y] as [number, number]);
        const facts = await there.evaluate((t) => ({ drawn: t.drawn, control: t.control, frame: t.frame, none: !t.el, words: t.words })).catch(() => ({ drawn: false, control: "", frame: false, none: true, words: [] as string[] }));
        if (facts.none) return { error: `didn't click: nothing is at (${x}, ${y})`, label, kind: "other" };
        if (facts.frame) return { blocked: `nothing was pressed at (${x}, ${y}): it is inside an embedded page`, label };
        const handle = (await there.evaluateHandle((t) => t.el)).asElement();
        if (!handle) return { error: `didn't click: nothing is at (${x}, ${y})`, label, kind: "other" };
        const info = await handle.evaluate(inspect);
        const what = (info.name || info.words || "").replace(/\s+/g, " ").trim().slice(0, 60);
        // A saved point is pressed again only where the same thing is.
        if (replaying && !shareAWord(cached.name, `${info.name} ${info.words}`)) return { error: `can't find it: '${mask(cached.name.slice(0, 40))}' isn't at (${x}, ${y}) now`, label, kind: "stale" };
        const how = pointPressOf(cached);
        const hovering = how.press === "hover";
        // Every set of words the press could set off: the element's, each one around it that takes the
        // click, and what the AI sees drawn there. Any the deny rules refuse, nothing is pressed. A hover
        // presses nothing, but touches nothing on the deny list either (as a hover by number).
        for (const words of [what, said, ...facts.words]) {
          if (!words) continue;
          const refused = hovering ? refusedName(words)?.replace("wasn't pressed", "wasn't touched") ?? (ctx.visitor ? refusedSignedOut(words)?.replace("wasn't pressed", "wasn't touched") : undefined) : refusedPress(words, ctx) ?? (ctx.visitor ? refusedSignedOut(words) : undefined);
          if (refused) return { blocked: refused, label };
        }
        if (facts.control) return { error: hovering ? `didn't hover at a point: ${mask(facts.control)} is there, a control with a name: hover it by its number in the snapshot` : `didn't click at a point: ${mask(facts.control)} is there, a control with a name: press it by its number in the snapshot`, label, kind: "other" };
        const stop = refusedControl(info, ctx, page.url());
        if (stop) return hovering ? (stop.off && ctx.visitor ? { error: `didn't hover: ${stop.why.replace(/ \(add --allow-host [^)]*\)$/, "")}, maybe an advert`, label } : { blocked: stop.why.replace("wasn't pressed", "wasn't touched"), label }) : offLinkOutcome(stop, ctx, label);
        cached = { type: "click_at", x, y, name: what, ...(said ? { what: mask(said).slice(0, 200) } : {}), vw: vp.width, vh: vp.height, ...how };
        label = labelOf(cached, mask);
        // Pressed on the element read above, at that point of it (Playwright checks nothing else is on top there).
        const box = await handle.boundingBox();
        if (!box) return { error: `didn't click: nothing is drawn at (${x}, ${y})`, label, kind: "other" };
        const position = { x: x - box.x, y: y - box.y };
        // A hover moves the pointer onto the element read above, at that point of it, and presses nothing.
        // The element read above is the one at that point: the pointer is moved there, nothing pressed (what the
        // hover shows may then cover the point, which is the hover working).
        if (hovering) await page.mouse.move(x, y, { steps: 2 });
        else if (how.press === "right") await handle.click({ button: "right", position, timeout: ACTION_MS });
        else if (how.press === "double") await handle.dblclick({ position, timeout: ACTION_MS });
        else if (how.press === "drag") {
          // A thing drawn on a canvas moved with the pointer held down, from the point by "x,y" pixels.
          // Where it lets go must be on the screen, and the words there meet the drop rules of a drag.
          const by = dragBy(how.by ?? "");
          if (!by) return { error: `didn't drag: drag_at at a point needs value "x,y", the pixels to drag it right and down, like "120,0"`, label, kind: "other" };
          const tx = x + by.x;
          const ty = y + by.y;
          if (tx < 0 || ty < 0 || tx >= vp.width || ty >= vp.height) return { error: `didn't drag: (${tx}, ${ty}) isn't on the screen (it is ${vp.width} × ${vp.height})`, label, kind: "other" };
          for (const w of await page.evaluate(wordsAtPoint, { x: tx, y: ty }).catch(() => [] as string[])) {
            const no = refusedName(w) ?? refusedPlace(w);
            if (no) return { blocked: `it wasn't dropped there: ${no.replace(/ wasn't pressed:/, " reads like a place that")}`, label };
          }
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.mouse.move(x + 4, y + 4, { steps: 2 });
          await page.mouse.move(tx, ty, { steps: 16 });
          await page.waitForTimeout(120);
          await page.mouse.up();
        } else await handle.click({ position, timeout: ACTION_MS });
        break;
      }
      case "scroll_to": {
        // Words of the page brought into view; nothing pressed, nothing typed.
        const words = cached.text.replace(/\s+/g, " ").trim();
        if (!words) return { error: "scroll_to needs the words to scroll to", label };
        // The words whole ("Save" is not in "Saved").
        const shown = () => page.getByText(wholeWords(words)).filter({ visible: true });
        // The box named (the list an element is in): the box that scrolls is held, not the row named, as a
        // list that draws only the rows in view takes that row away once it scrolls past it.
        let box: ElementHandle<Element> | null = null;
        if (cached.target) {
          const found = await find();
          if ("error" in found) return { error: found.error, label, kind: found.kind };
          el = found.el;
          if (found.live) {
            const info = await el.evaluate(inspect, undefined, { timeout: 3000 });
            cached = { ...cached, target: await savedIdentity(page, el, cached.target, info, mask) };
          }
          box = (await el.evaluateHandle(scrollerOf)).asElement();
          if (!box) return { error: "didn't scroll: neither it nor any box around it scrolls; scroll_to without a ref scrolls the page", label, kind: "other" };
        }
        // Scrolled for, as a person scrolls an endless feed or a table that draws only the rows in
        // view: the page, then each box inside it, a screen at a time, waiting at an end for more to load,
        // until new words show (never the ones on screen when it began: a hint naming what to find).
        const seeker = await page.evaluateHandle(makeSeeker, { words, box, endWaitMs: SEEK.endWaitMs });
        const begin = await seeker.evaluate((s) => s.start());
        if (begin.brought) break;
        const baseCount = await shown().count().catch(() => 0);
        // Words the browser finds and the page's own reading doesn't (inside a shadow root): as before.
        if (!begin.inView && baseCount > 0) {
          await shown().first().scrollIntoViewIfNeeded({ timeout: ACTION_MS });
          break;
        }
        const reach = begin.inView ? { rounds: SEEK.shownRounds, ms: SEEK.shownMs } : { rounds: SEEK.rounds, ms: SEEK.ms };
        const until = Date.now() + reach.ms;
        let rounds = 0;
        let hit = false;
        let end = false;
        let grew = 0;
        const more = async () => (await shown().count().catch(() => 0)) > baseCount;
        if (begin.scrollers) {
          while (rounds < reach.rounds && Date.now() < until) {
            rounds++;
            const r = await seeker.evaluate((s) => s.step());
            if (r.grew) grew++;
            if (r.found || (rounds % 5 === 0 && !begin.inView && (await more()))) {
              hit = true;
              break;
            }
            if (r.done) {
              end = true;
              break;
            }
          }
        } else {
          // Nothing that scrolls by its own box (a page that moves only by the wheel): the wheel, until
          // nothing changes 3 times.
          const middle = await page.evaluate(mainScroller).catch(() => null);
          const size = page.viewportSize() ?? { width: 1280, height: 800 };
          let mark = await page.evaluate(scrollMark).catch(() => "");
          let still = 0;
          while (rounds < Math.min(reach.rounds, SCROLL_UNTIL.rounds) && Date.now() < until) {
            rounds++;
            await page.mouse.move(middle?.x ?? size.width / 2, middle?.y ?? size.height / 2);
            await page.mouse.wheel(0, Math.round(size.height * 0.8));
            await page.waitForTimeout(300);
            await page.waitForLoadState("networkidle", { timeout: 1500 }).catch(() => {});
            if ((await seeker.evaluate((s) => s.check()).catch(() => false)) || (!begin.inView && (await more()))) {
              hit = true;
              break;
            }
            const now = await page.evaluate(scrollMark).catch(() => "");
            still = now === mark ? still + 1 : 0;
            mark = now;
            if (still >= SCROLL_UNTIL.stillRounds) {
              end = true;
              break;
            }
          }
        }
        if (!hit) {
          if (begin.inView) {
            // The words were on screen already: put back, and the actor told where they show.
            await seeker.evaluate((s) => s.restore()).catch(() => {});
            const cover = begin.covered === undefined ? "" : begin.covered ? `, but '${mask(begin.covered).slice(0, 60)}' covers it at its middle` : ", nothing covering it";
            return { error: `'${mask(words).slice(0, 60)}' is already on screen (in '${mask(begin.shownAs).slice(0, 80)}'${cover}), and scrolling on ${rounds} time${rounds === 1 ? "" : "s"} showed it nowhere else: if that isn't what you want, it may come only after an action (a button, a filter), or try other words`, label, kind: "other" };
          }
          // Not found, every box put back where it was, as when the words were on screen already.
          await seeker.evaluate((s) => s.restore()).catch(() => {});
          return { error: `didn't find '${mask(words).slice(0, 60)}': scrolled ${rounds} times${end ? ", to the end, where nothing more loaded" : ""}${begin.scrollers ? ", and put back where it was" : ""}`, label, kind: "other" };
        }
        if (!(await seeker.evaluate((s) => s.check()).catch(() => false))) await shown().last().scrollIntoViewIfNeeded({ timeout: ACTION_MS }).catch(() => {});
        said = `found after scrolling ${rounds} time${rounds === 1 ? "" : "s"}${grew ? `; new content loaded as it scrolled (${grew} time${grew === 1 ? "" : "s"})` : ""}`;
        break;
      }
      case "upload": {
        // A file given to a file field, its "Browse" button or a drop zone. Only to the person's own
        // app: a file sent to a site that isn't theirs is published, as a post is.
        if (ctx.visitor || ctx.notOwned) return { blocked: "no file was uploaded: a file is only sent to your own app, never to a site that isn't yours", label };
        const found = await find();
        if ("error" in found) return { error: found.error, label, kind: found.kind };
        el = found.el;
        const info = await el.evaluate(inspect, undefined, { timeout: 3000 });
        // A file field's own name ("Choose File") is the browser's, not words of the page: not compared.
        const fileField = await el.evaluate((e) => e.tagName === "INPUT" && (e as HTMLInputElement).type === "file", undefined, { timeout: 2000 }).catch(() => false);
        if (found.live && !fileField && cached.target.name && !shareAWord(cached.target.name, info.words || info.name || info.label)) return { error: STALE, label, kind: "stale" };
        if (/^https?:/.test(info.doc) && !typeOk(info.doc, ctx)) return { blocked: `no file was uploaded: the field is inside an embedded page of another site (${hostOf(info.doc, page.url())})`, label };
        const input = (await el.evaluateHandle(fileInputOf, undefined)).asElement() as ElementHandle<HTMLInputElement> | null;
        const accept = input ? ((await input.getAttribute("accept").catch(() => null)) ?? "") : "";
        // Several files ("txt, pdf", "@a.csv, @b.csv") go to a field that takes several, all at once: one
        // at a time, such a field keeps only the last. A file this run downloaded (a local site only) may go back.
        const kept = downloadsOf(page);
        const picked = uploadFiles(cached.value, { ...(ctx.values.fromPerson !== undefined ? { fromPerson: ctx.values.fromPerson } : {}), accept, ...(ctx.samples ? { samples: ctx.samples } : {}), ...(ctx.projectFiles ? { projectFiles: ctx.projectFiles } : {}), ...(kept?.keepIn ? { downloaded: (v: string) => kept.keptFile(v) } : {}), ...(kept?.keepIn ? { madeIn: join(kept.keepIn, "made-up") } : {}) });
        if ("refused" in picked) return { error: `didn't upload: ${picked.refused}`, label, kind: "other" };
        const file = picked.files[0]!;
        const paths = picked.files.map((f) => f.path);
        if (paths.length > 1 && input && !(await input.evaluate((i) => i.multiple).catch(() => false))) return { error: "didn't upload: this field takes one file: give it one", label, kind: "other" };
        if (found.live) cached = { ...cached, target: await savedIdentity(page, el, cached.target, info, mask) };
        label = labelOf({ ...cached, value: paths.map((p) => basename(p)).join(", ") }, mask);
        const name = basename(file.path);
        // The words of what was picked (its button, its zone) and of the file field it gives the file to
        // (its label, its name) are read as a click's are, whichever way the file goes in: a field that
        // sends as soon as a file is chosen ("Upload and send to all customers") is a press.
        const fieldWords = input ? await input.evaluate((i) => [i.getAttribute("aria-label") ?? "", i.title, ...[...(i.labels ?? [])].map((l) => l.textContent ?? "")].map((w) => w.replace(/\s+/g, " ").trim()).filter(Boolean)).catch(() => [] as string[]) : [];
        const why = [fileField ? "" : info.name || cached.target.name, info.label ?? "", ...fieldWords].filter(Boolean).map((w) => refusedPress(w, ctx) ?? (ctx.visitor ? refusedSignedOut(w) : undefined)).find(Boolean);
        if (why) return { blocked: why.replace("wasn't pressed", "wasn't given a file"), label };
        if (input) await input.setInputFiles(paths, { timeout: ACTION_MS });
        else {
          // A button or zone with no file field of its own: pressed as a click is (its words read above),
          // and the picker it opens answered; a zone that opens none gets the file dropped on it.
          const stop = refusedControl(info, ctx, page.url());
          if (stop) return offLinkOutcome(stop, ctx, label);
          const chooser = page.waitForEvent("filechooser", { timeout: 4000 }).catch(() => undefined);
          await pressClick(el);
          const picker = await chooser;
          if (picker && paths.length > 1 && !picker.isMultiple()) return { error: "didn't upload: its file picker takes one file: give it one", label, kind: "other" };
          if (picker) await picker.setFiles(paths, { timeout: ACTION_MS });
          else if (paths.length > 1) return { error: "didn't upload: no file picker opened, and only one file is dropped at a time", label, kind: "other" };
          else {
            await el.evaluate(dropFile, { name, type: MIME[extname(name).toLowerCase()] ?? "application/octet-stream", b64: readFileSync(file.path).toString("base64") }, { timeout: ACTION_MS });
            said = "no file picker opened, so the file was dropped onto it";
          }
        }
        const misfit = picked.files.map((f) => basename(f.path)).find((n) => !accepts(accept, n));
        const fits = misfit ? `; the field asks for ${accept.slice(0, 60)}` : "";
        const from = (f: (typeof picked.files)[number]) => (f.sample ? " (a built-in test file)" : f.project ? " (a project file)" : f.downloaded ? " (the file this run downloaded)" : f.madeUp ? " (a made-up test file with the name the goal gives)" : "");
        said = [said, `gave it ${picked.files.map((f) => `${basename(f.path)}${from(f)}`).join(", ")}${fits}`].filter(Boolean).join("; ");
        break;
      }
      case "drag":
      case "drag_at": {
        // A thing moved with the pointer held down (a card to a column, a row to a new place, a
        // splitter). What it is, and where it is dropped, are read and refused as a click's words are.
        // A drag's thing and its drop place may be named by their words: drop places rarely have a number.
        const source = cached.type === "drag" && !cached.target ? await byWords(page, cached.from ?? "") : await find();
        if ("error" in source) return { error: source.error, label, kind: source.kind };
        el = source.el;
        const live = "live" in source && source.live;
        const info = await el.evaluate(inspect, undefined, { timeout: 3000 });
        const own = cached.type === "drag" ? (cached.target?.name ?? cached.from ?? "") : cached.target.name;
        if (live && own && !shareAWord(own, info.words || info.name)) return { error: STALE, label, kind: "stale" };
        // A board's card titled "Fix payment bug" is a record, not a payment: its own title is read in the page.
        if (refusedName(info.name) ?? refusedName(own)) ctx.record = (await el.evaluate(recordOf, undefined, { timeout: 3000 }).catch(() => null)) ?? undefined;
        const why = refusedOwn(info.name, ctx, info.doc) ?? refusedOwn(own, ctx, info.doc);
        if (why) return { blocked: why.replace("wasn't pressed", "wasn't dragged"), label };
        let end: { x: number; y: number } | undefined;
        let dest: Locator | undefined;
        if (cached.type === "drag") {
          const r = to?.ref ? await locateLive(page, to.ref) : cached.to ? await locateSaved(page, cached.to, ctx.rules, ctx.savedOrigin ? { savedOrigin: ctx.savedOrigin, start: ctx.start } : undefined) : await byWords(page, cached.onto ?? "");
          if (!("el" in r)) return { error: `can't find where to drop it: ${"missing" in r ? r.missing : "error" in r ? r.error : "it isn't on the page"}`, label, kind: "stale" };
          dest = r.el;
          const toInfo = await dest.evaluate(inspect, undefined, { timeout: 3000 });
          // Where it goes is read too: a "Trash" or "Delete" zone is never dropped on.
          const zone = await dest.evaluate(dropZoneWords, undefined, { timeout: 2000 }).catch(() => "");
          const onto = [toInfo.name, cached.to?.name ?? cached.onto ?? "", zone].map((w) => refusedName(w) ?? refusedPlace(w)).find(Boolean);
          if (onto) return { blocked: `it wasn't dropped there: ${onto.replace(/ wasn't pressed:/, " reads like a place that")}`, label };
          if (to?.ref && cached.to) cached = { ...cached, to: await savedIdentity(page, dest, cached.to, toInfo, mask) };
        } else {
          end = dragBy(cached.value);
          if (!end) return { error: `drag_at needs "x,y": the pixels to drag it right and down (negative: left and up), each at most 2000, like "120,0"`, label };
        }
        if (live && cached.target) cached = { ...cached, target: await savedIdentity(page, el, cached.target, info, mask) } as typeof cached;
        // What is under the pointer where it lets go is read too (a drag by pixels has no other drop
        // place to read; a named one may sit inside a "Deleted" column): refused as the drop place is.
        const under = async (x: number, y: number) => {
          const words = await page.evaluate(wordsAtPoint, { x, y }).catch(() => [] as string[]);
          for (const w of words) {
            const no = refusedName(w) ?? refusedPlace(w);
            if (no) return `it wasn't dropped there: ${no.replace(/ wasn't pressed:/, " reads like a place that")}`;
          }
          return undefined;
        };
        // What the page shows before, and the box it is dropped in: read after, to say what the drop did.
        const markBefore = await page.evaluate(pageMark).catch(() => "");
        const boxMark = dest ? `b${Date.now().toString(36)}` : "";
        if (dest) await dest.evaluate(markDropBox, boxMark, { timeout: 2000 }).catch(() => {});
        const thingWords = dest ? ((await el.evaluate((e) => (e as HTMLElement).innerText ?? e.textContent ?? "", undefined, { timeout: 1500 }).catch(() => "")) as string).replace(/\s+/g, " ").trim() : "";
        const boxBefore = dest ? await page.locator(`[data-cm-dropbox="${boxMark}"]`).first().evaluate((e) => (e as HTMLElement).innerText, undefined, { timeout: 1500 }).catch(() => undefined) : undefined;
        const stopped = await dragPointer(page, el, dest ?? end!, under);
        if (stopped) return { blocked: stopped, label };
        if (dest) ({ said, landed } = await afterDrop(page, el, dest, markBefore, boxMark, mask, { thing: thingWords || own, box: boxBefore }));
        break;
      }
      case "slide": {
        // A slider set to a number: with its keys first (as a person using the keyboard), then by the
        // pointer along its track, then (a range input) its value set as a drag would leave it. Read back.
        const found = await find();
        if ("error" in found) return { error: found.error, label, kind: found.kind };
        el = found.el;
        const info = await el.evaluate(inspect, undefined, { timeout: 3000 });
        if (found.live && cached.target.name && !shareAWord(cached.target.name, info.words || info.name || info.label)) return { error: STALE, label, kind: "stale" };
        const why = refusedName(info.name || cached.target.name) ?? refusedName(info.label);
        if (why) return { blocked: why.replace("wasn't pressed", "wasn't moved"), label };
        const want = slideValue(cached.value);
        if (want === undefined) return { error: "slide needs a number, like 40", label };
        const thumb = (await el.evaluate((e) => e.matches("input[type=range], [role=slider]"), undefined, { timeout: 2000 })) ? el : el.locator("input[type=range], [role=slider]").first();
        const s = await thumb.evaluate(sliderOf, undefined, { timeout: 2000 }).catch(() => null);
        if (!s) return { error: "it isn't a slider (a range or role slider): fill it or click it instead", label, kind: "other" };
        if (want < s.min || want > s.max) return { error: `the slider goes from ${s.min} to ${s.max}`, label, kind: "other" };
        if (found.live) cached = { ...cached, target: await savedIdentity(page, el, cached.target, info, mask) };
        const reached = await slideTo(page, thumb, want, s);
        const tol = Math.max(s.step || 0, (s.max - s.min) / 1000) / 2 + 1e-9;
        if (reached === undefined || Math.abs(reached - want) > tol) return { error: `the slider ${reached === undefined ? "couldn't be read" : `stopped at ${reached}`}, not ${want}${s.step ? ` (it moves in steps of ${s.step})` : ""}`, label, kind: "other" };
        said = `the slider is at ${reached}`;
        break;
      }
      case "switch_tab": {
        // Another tab shown (a window the page opened, or the first again): nothing pressed.
        if (!ctx.tabs) return { error: "there's only one tab: a window the page opens is followed in this tab", label, kind: "other" };
        // What the tab left shows is said with the switch (a code to enter here): the actor sees one tab at a time.
        const leftText = (await page.evaluate(() => (document.body?.innerText ?? "").replace(/\s+/g, " ").trim()).catch(() => "")).slice(0, 300);
        const why = ctx.tabs.switchTo(cached.value);
        if (why) return { error: why, label, kind: "other" };
        await page.bringToFront().catch(() => {});
        said = `the tabs: ${ctx.tabs.describe()}${leftText ? `; the tab left showed: "${mask(leftText)}"` : ""}`;
        break;
      }
      case "download": {
        // Pressed exactly as a click is (every rule of a click), then the file it gave read.
        const files = downloadsOf(page);
        if (!files) return { error: "this run doesn't take downloads", label };
        const coming = files.next(15_000);
        const pressed = await actOnce(ctx, { type: "click", target: cached.target }, target, settle);
        if (!("done" in pressed)) return { ...pressed, label };
        cached = { type: "download", target: (pressed.done as { target: Target }).target };
        const got = await coming;
        if (!got) return { error: "pressing it gave no file within 15 s", label, kind: "other" };
        return { done: cached, label, ...(pressed.settledMs !== undefined ? { settledMs: pressed.settledMs } : {}), note: [pressed.note, saidOf(got, mask)].filter(Boolean).join("; ") };
      }
      case "navigate": {
        // A link from the inbox ({admin.magic_link}), fetched now: never cached, never shown.
        let address = cached.url;
        if (usesPlaceholder(address)) {
          const filmed = recordedValue(ctx.values, address);
          if (filmed) return { error: filmed.replace("didn't type", "didn't open"), label };
          const names = placeholderNames(address);
          if (names.some(isPasswordName)) return { error: "didn't go there: a password is never put in an address", label };
          const made = await freshFor(ctx.values, address);
          if ("blocked" in made) return { blocked: made.blocked, label };
          const missing = names.find((n) => !(n in made.values.vars));
          if (missing) return { error: `didn't go there: {${missing}} isn't a link this test can open (only an emailed sign-in link is)`, label };
          address = fillPlaceholders(address, (n) => made.values.vars[n]);
        }
        let to: string;
        try {
          to = new URL(address, page.url()).href;
          to = navigateOnReplay(to, ctx.savedOrigin, ctx.start);
        } catch {
          return { error: "didn't go there: it isn't an address", label };
        }
        if (!onSite(to, ctx.start, ctx.allowHosts)) return { blocked: `${hostOf(to, page.url())} is another site (add --allow-host ${hostnameOf(to, page.url())} to allow it)`, label };
        // A sign-in link ({admin.magic_link}) opens only on one of the account's exact hosts.
        if (usesPlaceholder(cached.url) && ctx.accountHosts && placeholderNames(cached.url).some((n) => !(n in ctx.values.vars) && n.includes(".")) && !ctx.accountHosts.includes(exactHost(to))) return { blocked: `didn't go there: the sign-in link is for ${ctx.accountHosts[0]}, and it goes to ${exactHost(to) || "another page"}`, label };
        const went = Date.now();
        await page.goto(to, { timeout: 20_000, waitUntil: "domcontentloaded" });
        settledMs = Date.now() - went;
        // Of the page opened (nothing is pressed). An emailed link is named by its placeholder, never its address.
        await takeRecord(ctx, undefined, { kind: "open" }, usesPlaceholder(cached.url) ? cached.url : undefined);
        break;
      }
      case "wait":
        await page.waitForTimeout(cached.ms);
        break;
    }
    // What the action started, waited for; a wait asked for is its own.
    settledMs += cached.type === "wait" ? cached.ms : await settle();
  } catch (error) {
    const off = ctx.offSite();
    if (off) return { blocked: off, label };
    // Never Playwright's call log: what was in the way, in words the actor can use.
    const said = await explainError(error instanceof Error ? error.message : String(error), { verb: cached.type === "click" ? "click" : cached.type === "hover" ? "hover" : cached.type === "dblclick" ? "double-click" : cached.type === "rightclick" ? "right-click" : cached.type === "long_press" ? "long-press" : cached.type === "check" || cached.type === "uncheck" ? cached.type : cached.type === "fill" ? "fill it" : cached.type === "select" ? "select it" : cached.type === "type" ? "type" : cached.type, ...(el ? { el } : {}), mask });
    // Covered by a cookie bar: the tester answers it "no" itself (its own Reject or "Necessary only",
    // never accept), then tries the same action once more. A few times a run at most; never in a test about cookies.
    if (said.kind === "covered" && !ctx.aboutCookies && CONSENT_WORDS.test(said.error) && (consentAnswered.get(ctx) ?? 0) < 3) {
      consentAnswered.set(ctx, (consentAnswered.get(ctx) ?? 0) + 1);
      const pressed = await rejectConsent(page, { waitMs: 500, goneMs: 4000 }).catch(() => undefined);
      if (pressed) {
        const again = await act(ctx, action, target, to);
        const first = `the tester answered the cookie bar "no" itself first (${mask(pressed)})`;
        return "done" in again ? { ...again, note: again.note ? `${first}; ${again.note}` : first } : again;
      }
    }
    return { error: said.error, label, kind: said.kind };
  }
  await page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => {});
  const off = ctx.offSite() ?? (siteOk(page.url(), ctx) ? undefined : `it went off the site, to ${hostOf(page.url(), ctx.start)}`);
  if (off) return { blocked: off, label };
  // A form the browser wouldn't send (a required field left empty) shows only as a bubble no snapshot has: said here.
  const fields = unsentFields ? await unsentFields().catch(() => [] as string[]) : [];
  const note = [fields.length ? `the form wasn't sent: ${mask(fields.join(", "))}` : "", said ? mask(said) : ""].filter(Boolean).join("; ");
  return { done: cached, label, settledMs, ...(note ? { note } : {}), ...(landed ? { landed } : {}), ...(selected ? { selected } : {}), ...(formAt ? { form: formAt } : {}) };
}

/** A drag as it is saved: its element (or its words) and where it goes (an element, or words). */
function dragOf(action: Extract<Action, { type: "drag" }> | Extract<CachedAction, { type: "drag" }>, target: (Target & { ref?: string }) | undefined, to: (Target & { ref?: string }) | undefined): Extract<CachedAction, { type: "drag" }> {
  const a = action as { target?: Target; from?: string; to?: Target | string; onto?: string; text?: string };
  const source = target ? { target: plain(target) } : a.target ? { target: plain(a.target) } : { from: String(a.from ?? a.text ?? "").replace(/\s+/g, " ").trim() };
  const dest = to ? { to: plain(to) } : typeof a.to === "object" && a.to ? { to: plain(a.to) } : { onto: String(a.onto ?? (typeof a.to === "string" ? a.to : "")).replace(/\s+/g, " ").trim() };
  return { type: "drag", ...source, ...dest };
}

/**
 * An element found by its words, for what has no number: a region, list or group of that name, or
 * the one visible element whose words are exactly these (then the one that holds them).
 */
async function byWords(page: Page, words: string): Promise<{ el: Locator } | { error: string; kind: ErrorKind }> {
  const w = words.replace(/\s+/g, " ").trim();
  if (!w) return { error: "it needs the element's number, or its words", kind: "other" };
  for (const role of ["region", "group", "list", "listbox", "grid", "row", "listitem", "article", "tabpanel", "form"] as const) {
    const l = page.getByRole(role, { name: w, exact: true }).filter({ visible: true });
    if ((await l.count().catch(() => 0)) === 1) return { el: l };
  }
  for (const exact of [true, false]) {
    const l = page.getByText(w, { exact }).filter({ visible: true });
    const n = await l.count().catch(() => 0);
    if (n === 1 && exact) return { el: l };
    // A box that names itself so (a "dropzone" box, a "Done" column labelled so) before words that only
    // mention it among others (a hint saying "drag it into the dropzone" is no place to drop).
    if (!exact) {
      const mark = `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      if ((await page.evaluate(markNamedBy, { words: w, mark }).catch(() => 0)) === 1) return { el: page.locator(`[data-cm-named="${mark}"]`) };
    }
    if (n === 1) return { el: l };
    if (n > 1) return { error: `${n} things on the page say '${w.slice(0, 60)}': give its number instead`, kind: "other" };
  }
  return { error: `no words '${w.slice(0, 60)}' show on the page`, kind: "stale" };
}

/**
 * The one visible element on the page whose words are exactly these (spaces aside), the innermost that
 * holds them (the words, not the box around them): what a hover by words moves over. Several: which is
 * meant can't be told, so none is touched.
 */
export async function shownWords(page: Page, words: string): Promise<{ el: Locator; live: false } | { error: string; kind: ErrorKind }> {
  const w = words.replace(/\s+/g, " ").trim();
  if (!w) return { error: "it needs the element's number, or its words", kind: "other" };
  const re = new RegExp(`^\\s*${w.split(" ").map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+")}\\s*$`);
  const all = page.getByText(re).filter({ visible: true });
  // The innermost: one that holds no other with the same words (the span, not the box around it).
  const at = await all.evaluateAll((els) => els.flatMap((e, i) => (els.some((o) => o !== e && e.contains(o)) ? [] : [i]))).catch(() => [] as number[]);
  const n = at.length;
  if (n === 1) return { el: all.nth(at[0]!), live: false };
  if (n > 1) return { error: `${n} things on the page say '${w.slice(0, 60)}': give its number instead`, kind: "other" };
  return { error: `no words '${w.slice(0, 60)}' show on the page by themselves`, kind: "stale" };
}

/** Runs in the page: the words of the drop zone this element is in (its nearest named box), to read before a drop. Self-contained. */
function dropZoneWords(e: Element): string {
  for (let x: Element | null = e; x && x !== e.ownerDocument.body; x = x.parentElement) {
    const name = x.getAttribute("aria-label") || (x.matches("section, [role=region], [role=group], [role=list], ul, ol") ? (x.querySelector("h1,h2,h3,h4,h5,h6")?.textContent ?? "") : "");
    if (name.trim()) return name.trim().slice(0, 80);
  }
  return "";
}

/**
 * A drag as a person's hand does it: the pointer down on the middle of the element, a few small
 * moves (past a library's start distance), then on to the middle of where it goes (or by x,y), a
 * moment there, and up. Native drag and drop and pointer-driven lists both see a real drag.
 */
async function dragPointer(page: Page, from: Locator, to: Locator | { x: number; y: number }, refuse?: (x: number, y: number) => Promise<string | undefined>): Promise<string | undefined> {
  if ("evaluate" in to) await to.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
  await from.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
  // Where the pointer really reaches each (not covered, on screen), the middle first.
  const fromAt = await from.evaluate(reachOf, undefined, { timeout: 2000 }).catch(() => undefined);
  const toAt = "evaluate" in to ? await to.evaluate(reachOf, undefined, { timeout: 2000 }).catch(() => undefined) : undefined;
  const unreached = reachProblem(fromAt, "the thing to drag") ?? reachProblem(toAt, "where it goes");
  if (unreached) throw new Error(unreached);
  const a = await from.boundingBox({ timeout: 3000 });
  if (!a) throw new Error("element is not visible");
  const fa = fromAt && "fx" in fromAt ? fromAt : { fx: 0.5, fy: 0.5 };
  const sx = a.x + a.width * fa.fx;
  const sy = a.y + a.height * fa.fy;
  let tx: number;
  let ty: number;
  if ("evaluate" in to) {
    const b = await to.boundingBox({ timeout: 3000 });
    if (!b) throw new Error("element is not visible");
    const ta = toAt && "fx" in toAt ? toAt : { fx: 0.5, fy: 0.5 };
    tx = b.x + b.width * ta.fx;
    ty = b.y + b.height * ta.fy;
  } else {
    tx = sx + to.x;
    ty = sy + to.y;
  }
  // Read before the pointer goes down: nothing is picked up to be dropped somewhere refused.
  // The thing dragged is marked for the read (it may follow the pointer): its own column isn't where it goes.
  await from.evaluate((e) => e.setAttribute("data-cm-dragged", "")).catch(() => {});
  const before = await refuse?.(tx, ty);
  if (before) {
    await from.evaluate((e) => e.removeAttribute("data-cm-dragged")).catch(() => {});
    return before;
  }
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + 4, sy + 4, { steps: 2 });
  await page.mouse.move(sx + 10, sy + 10, { steps: 2 });
  await page.mouse.move(tx, ty, { steps: 16 });
  await page.mouse.move(tx + 1, ty + 1);
  await page.waitForTimeout(120);
  // And again just before letting go (the page may have moved under it): refused, it goes back home.
  const now = await refuse?.(tx + 1, ty + 1);
  if (now) {
    await page.mouse.move(sx + 10, sy + 10, { steps: 16 });
    await page.mouse.move(sx, sy, { steps: 2 });
    await page.keyboard.press("Escape").catch(() => {});
    await page.mouse.up();
    await from.evaluate((e) => e.removeAttribute("data-cm-dragged")).catch(() => {});
    return now;
  }
  await page.mouse.up();
  await from.evaluate((e) => e.removeAttribute("data-cm-dragged")).catch(() => {});
  return undefined;
}

/** Why the pointer can't reach a drag's thing or its drop place (covered, off screen, not shown), or undefined. */
export function reachProblem(r: Reach | undefined, what: string): string | undefined {
  if (!r || "fx" in r) return undefined;
  if ("hidden" in r) return `didn't drag: ${what} isn't visible now`;
  if ("offscreen" in r) return `didn't drag: ${what} is off screen while the other is on it: scroll so both show, or drag it in two moves`;
  return `didn't drag: ${what} is covered by ${r.covered ? `'${r.covered}'` : "something else on the page"}: use what is open, or press Escape to close it`;
}

/**
 * After a pointer drag onto an element: whether the page changed; if it didn't and the thing is an
 * HTML5 draggable, the browser's drag events onto the same place (dropped only where the page takes it).
 * Said as what the drop did: the words of the box it was dropped in, or that nothing changed.
 */
async function afterDrop(page: Page, el: Locator, dest: Locator, before: string, boxMark: string, mask: (s: string) => string, was: { thing: string; box: string | undefined }): Promise<{ said: string | undefined; landed: boolean }> {
  await page.waitForTimeout(150);
  const changedNow = async () => before !== "" && (await page.evaluate(pageMark).catch(() => before)) !== before;
  let changed = await changedNow();
  let how: "pointer" | "events" = "pointer";
  if (!changed && before !== "" && (await el.evaluate(html5Draggable, undefined, { timeout: 2000 }).catch(() => false))) {
    const at = await dest.evaluate(reachOf, undefined, { timeout: 2000 }).catch(() => undefined);
    const to = await dest.elementHandle({ timeout: 2000 }).catch(() => null);
    if (to && at && "fx" in at) {
      const dropped = await el.evaluate(html5Drop, { to, fx: at.fx, fy: at.fy }, { timeout: 3000 }).catch(() => false);
      await to.dispose().catch(() => {});
      if (dropped) {
        await page.waitForTimeout(150);
        changed = await changedNow();
        how = "events";
      }
    }
  }
  const box = page.locator(`[data-cm-dropbox="${boxMark}"]`).first();
  const words = changed ? await box.evaluate((e) => (e as HTMLElement).innerText, undefined, { timeout: 1500 }).catch(() => undefined) : undefined;
  await box.evaluate((e) => e.removeAttribute("data-cm-dropbox"), undefined, { timeout: 1000 }).catch(() => {});
  // The page couldn't be read before: nothing is said about what the drop did (not "nothing changed").
  return { said: before === "" ? undefined : dropSaid(changed, how, words, mask), landed: changed && landedIn(was.thing, was.box, words) };
}

/** Runs in the page: the words of everything under a point (each element's name, and its drop zone's), to read before a drop. Self-contained. */
function wordsAtPoint(p: { x: number; y: number }): string[] {
  const out = new Set<string>();
  for (const e of document.elementsFromPoint(p.x, p.y).slice(0, 12)) {
    if (e === document.body || e === document.documentElement || e.closest("[data-cm-dragged]")) continue;
    for (const a of ["aria-label", "title", "data-label"]) {
      const v = e.getAttribute(a);
      if (v?.trim()) out.add(v.trim().slice(0, 80));
    }
    for (let x: Element | null = e; x && x !== document.body; x = x.parentElement) {
      const name = x.getAttribute("aria-label") || (x.matches("section, [role=region], [role=group], [role=list], ul, ol") ? (x.querySelector("h1,h2,h3,h4,h5,h6")?.textContent ?? "") : "");
      if (name.trim()) {
        out.add(name.trim().slice(0, 80));
        break;
      }
    }
  }
  return [...out];
}

/** A slider moved to `want`: its keys, then the pointer along its track, then a range's value set. Its value after, or undefined. */
async function slideTo(page: Page, thumb: Locator, want: number, s: NonNullable<ReturnType<typeof sliderOf>>): Promise<number | undefined> {
  const read = async () => (await thumb.evaluate(sliderOf, undefined, { timeout: 2000 }).catch(() => null))?.now;
  const close = (v: number | undefined) => v !== undefined && Math.abs(v - want) <= Math.max(s.step || 0, (s.max - s.min) / 1000) / 2 + 1e-9;
  const keys = async (limit: number) => {
    await thumb.focus({ timeout: 2000 }).catch(() => {});
    let now = await read();
    let stuck = 0;
    for (let i = 0; i < limit && now !== undefined && !close(now) && stuck < 2; i++) {
      await page.keyboard.press(now < want ? (s.vertical ? "ArrowUp" : "ArrowRight") : (s.vertical ? "ArrowDown" : "ArrowLeft"));
      const next = await read();
      // Past it: a step too big to land on the number (it is said as where it stopped).
      if (next !== undefined && now !== undefined && (next - want) * (now - want) < 0) return next;
      stuck = next === now ? stuck + 1 : 0;
      now = next;
    }
    return now;
  };
  const steps = s.step ? Math.abs(want - s.now) / s.step : Infinity;
  if (steps <= 200 || !s.native) {
    const now = await keys(s.native ? 200 : 300);
    if (close(now)) return now;
  }
  if (!s.native) {
    // The pointer along its track (the box the thumb sits in), then the keys for the last steps.
    const track = await thumb.locator("xpath=..").boundingBox({ timeout: 2000 }).catch(() => null);
    const box = await thumb.boundingBox({ timeout: 2000 }).catch(() => null);
    if (track && box && s.max > s.min) {
      const f = (want - s.min) / (s.max - s.min);
      const at = s.vertical ? { x: box.x + box.width / 2, y: track.y + track.height * (1 - f) } : { x: track.x + track.width * f, y: box.y + box.height / 2 };
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(at.x, at.y, { steps: 10 });
      await page.mouse.up();
      return keys(40);
    }
    return read();
  }
  await thumb.evaluate(setRange, want, { timeout: 2000 });
  return read();
}

/** The host name alone, as --allow-host takes it: "localhost", not "localhost:4517". */
function hostnameOf(address: string, base: string): string {
  try {
    return new URL(address, base).hostname || address.slice(0, 40);
  } catch {
    return address.slice(0, 40);
  }
}

function hostOf(address: string, base: string): string {
  try {
    return new URL(address, base).host || address.slice(0, 40);
  } catch {
    return address.slice(0, 40);
  }
}

/**
 * Keeps the test on its site, for every tab of its browser: a navigation of the page itself to
 * another site is stopped before it is sent, and so is a redirect to one. A new tab or window sends
 * nothing to another site (its first address included): where it goes on this site is followed in
 * the test's own tab, and it is closed. Returns what was stopped last, once, for act() to report.
 */
/** An address on this machine: localhost, *.localhost, 127.x, ::1. */
const onThisMachine = (url: string): boolean => {
  try {
    const h = new URL(url).hostname.replace(/^\[|\]$/g, "");
    return h === "localhost" || h.endsWith(".localhost") || /^127\.\d+\.\d+\.\d+$/.test(h) || h === "::1";
  } catch {
    return false;
  }
};

export async function guardSite(page: Page, start: string, allowHosts: readonly string[], o: { consent?: () => boolean; owner?: OwnerAccess; keepPopup?: (url: string) => boolean; /** Also on the site (a payment provider's page, in a pay run). */ alsoAllow?: (url: string) => boolean; /** A window the page opens on the site with a link back to it (window.open) is kept here and shown, not followed. */ tabs?: Tabs } = {}): Promise<() => string | undefined> {
  let stopped: string | undefined;
  // While the first page opens (o.consent says so), a consent host (consent.<site>) counts as the
  // site: big sites send a first visit there to answer a cookie wall, and back. Only then.
  const allowed = (to: string) => onSite(to, start, allowHosts) || (Boolean(o.consent?.()) && consentHostFor(to, start)) || Boolean(o.alsoAllow?.(to));
  const leaving = (to: string) => `it tried to go to another site, ${hostOf(to, start)}, and was stopped (add --allow-host ${hostnameOf(to, start)} to allow it)`;
  const context = page.context();
  // A page load answered through this router has no address of its own, so Chromium takes it for a
  // public page and blocks what it asks of this machine (Local Network Access): a local app's script or
  // API on another local port would fail only under test. A start page on this machine may reach this
  // machine, as it does without the router: granted to its own origin, never to another site's.
  if (onThisMachine(start)) await context.grantPermissions(["local-network-access"], { origin: new URL(start).origin }).catch(() => {});
  /**
   * A request to the owner's exact host goes with the owner's headers (or one to the owner's Clerk
   * Frontend API's /v1/, with its Testing Token as a query parameter): fetched here with no redirect
   * followed and fulfilled, so a redirect to another host is answered as it is, and the next hop comes
   * back through this router, where another host gets nothing. True when it was handled here.
   */
  const ownerRoute = async (route: Route, req: Request): Promise<boolean> => {
    if (!o.owner) return false;
    const extra = ownerHeadersFor(o.owner, req.url());
    const tokened = extra ? undefined : clerkTokenUrl(o.owner, req.url());
    if (!extra && !tokened) return false;
    let res: Awaited<ReturnType<typeof route.fetch>>;
    try {
      // The request's own headers as the browser sent them (its cookies among them), and the owner's added.
      const sent = Object.fromEntries(Object.entries(await req.allHeaders()).filter(([k]) => !k.startsWith(":") && k !== "content-length"));
      res = extra ? await route.fetch({ headers: { ...sent, ...extra }, maxRedirects: 0, timeout: 30_000 }) : await route.fetch({ url: tokened!, maxRedirects: 0, timeout: 30_000 });
    } catch {
      // Never sent again another way: a request that failed with the owner's values fails.
      await route.abort("failed").catch(() => {});
      return true;
    }
    const location = res.headers()["location"];
    if (req.isNavigationRequest() && res.status() >= 300 && res.status() < 400 && location && !allowed(new URL(location, req.url()).href)) {
      stopped = leaving(new URL(location, req.url()).href);
      await route.abort("blockedbyclient").catch(() => {});
      return true;
    }
    await route.fulfill({ response: res }).catch(() => {});
    return true;
  };
  // On the context, not the page: a popup's requests are routed too, so they're stopped before they go.
  await context.route("**/*", async (route) => {
    const req = route.request();
    // A new tab's first request comes before its frame exists: Playwright can't name its page then.
    let from: Page | undefined;
    try {
      from = req.frame().page();
    } catch {
      from = undefined;
    }
    // A window kept (tabs) is held to the site as the test's own tab is, redirects included.
    if (from !== page && !o.tabs?.has(from)) {
      // Another tab or window: nothing it asks of another site is sent. Where it goes on this site is
      // followed in the test's own tab, and it is closed (below).
      if (allowed(req.url())) {
        if (await ownerRoute(route, req)) return;
        return route.fallback();
      }
      // The owner's Clerk Frontend API, asked from a kept sign-in window: with its token, never anything else.
      if (!req.isNavigationRequest() && (await ownerRoute(route, req))) return;
      if (req.isNavigationRequest()) stopped = `it opened another site, ${hostOf(req.url(), start)}, in a new tab, which was closed before it loaded (add --allow-host ${hostnameOf(req.url(), start)} to allow it)`;
      return route.abort("blockedbyclient").catch(() => {});
    }
    if (!req.isNavigationRequest()) {
      if (await ownerRoute(route, req)) return;
      return route.fallback();
    }
    // An embedded page of the test's site is held to the site as the page is (the test may act in it):
    // one of another site (an advert loading), or one not yet anywhere, goes on as it is.
    // A kept tab's own page loads are held as the test's tab's are (one written by script starts at about:blank).
    if (req.frame() !== (from ?? page).mainFrame()) {
      let was = "";
      try {
        was = req.frame().url();
      } catch {
        was = "";
      }
      if (!/^https?:/.test(was) || !allowed(was)) return route.fallback();
    }
    if (!allowed(req.url())) {
      stopped = leaving(req.url());
      return route.abort("blockedbyclient");
    }
    // The owner's host: fetched with its headers, a POST too (sent once, here), its redirect not followed.
    if (await ownerRoute(route, req)) return;
    // A redirect is followed by the browser without asking again, so a page load is fetched here
    // first: a redirect to another site is stopped before the browser follows it. Only a GET: a
    // form's POST is never sent twice (a redirect after one is caught below, as it lands).
    if (req.method() !== "GET") return route.fallback();
    let res: Awaited<ReturnType<typeof route.fetch>>;
    try {
      res = await route.fetch({ maxRedirects: 0, timeout: 30_000 });
    } catch {
      return route.fallback();
    }
    const location = res.headers()["location"];
    if (res.status() >= 300 && res.status() < 400 && location && !allowed(new URL(location, req.url()).href)) {
      stopped = leaving(new URL(location, req.url()).href);
      return route.abort("blockedbyclient");
    }
    return route.fulfill({ response: res });
  });
  // Whatever got past the above (a redirect after a POST) is still named when it lands.
  page.on("request", (req) => {
    if (req.isNavigationRequest() && req.frame() === page.mainFrame() && !allowed(req.url())) stopped ??= leaving(req.url());
  });
  // A tab that never asks for anything (about:blank, written by script) is closed all the same.
  context.on("page", (other) => {
    if (other === page) return;
    void other.waitForLoadState("domcontentloaded", { timeout: 10_000 }).catch(() => {}).then(async () => {
      const to = other.url();
      // A sign-in window the page opened to a host allowed for it (the provider, with --allow-host)
      // is left to finish and answer its opener. Nothing is done in it here, and nothing typed.
      if (o.keepPopup && to.startsWith("http") && o.keepPopup(to) && (await other.opener().catch(() => null)) === page) return;
      // A window the page itself opened on the site with a link back to it (window.open: a picker, a
      // preview) is kept and shown: following it here would lose what it answers back. A link's new tab
      // (no link back) is followed in this tab as before, so the video shows it.
      // A blank window the page writes into itself (window.open("") then document.write: a code, a
      // preview) is the opener's own page: kept the same way. Where it goes next is held to the site above.
      if (o.tabs?.roomy && ((to.startsWith("http") && onSite(to, start, allowHosts)) || to === "about:blank")) {
        const opener = await other.opener().catch(() => null);
        if (opener && o.tabs.has(opener)) {
          o.tabs.add(other, await other.title().catch(() => ""));
          return;
        }
      }
      await other.close().catch(() => {});
      if (to.startsWith("http") && onSite(to, start, allowHosts)) await page.goto(to, { timeout: 20_000, waitUntil: "domcontentloaded" }).catch(() => {});
    });
  });
  return () => {
    const said = stopped;
    stopped = undefined;
    return said;
  };
}

/**
 * The middle of an element on the screen, when it is the top page's and nothing covers it there now (the element
 * itself, or something inside it, is what the point hits), after it is scrolled into view: where a hover moves the
 * pointer. Nothing otherwise (covered, in a frame, not drawn). Measured, nothing pressed.
 */
export async function freeMiddle(el: Locator): Promise<{ x: number; y: number } | undefined> {
  await el.scrollIntoViewIfNeeded({ timeout: 2500 }).catch(() => {});
  const box = await el.boundingBox({ timeout: 2000 }).catch(() => null);
  if (!box || box.width < 1 || box.height < 1) return undefined;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const free = await el.evaluate((e, [px, py]) => {
    if (window !== window.top) return false;
    const root = e.getRootNode() as Document | ShadowRoot;
    const hit = root.elementFromPoint(px!, py!);
    return Boolean(hit) && (hit === e || e.contains(hit));
  }, [x, y], { timeout: 2000 }).catch(() => false);
  return free ? { x, y } : undefined;
}

/**
 * How a point press is pressed (types.ts PointPress), as given: a right or double click, a hover (nothing
 * pressed), or a drag by "x,y" pixels. Anything else is a left click.
 */
export function pointPressOf(a: { press?: unknown; by?: unknown }): { press?: "right" | "double" | "drag" | "hover"; by?: string } {
  if (a.press === "right" || a.press === "double" || a.press === "hover") return { press: a.press };
  if (a.press === "drag") return { press: "drag", by: typeof a.by === "string" ? a.by.trim() : "" };
  return {};
}

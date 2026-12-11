/**
 * Privacy: what this site does with a person's details, in plain words.
 *
 * It says what the code does and no more: what is kept when someone books or
 * asks a question, who gets it, and how to have it removed. Who runs the site
 * and where to write come from the server (`/v1/site`), because they are the
 * operator's to set.
 */
import { useQuery } from "@tanstack/react-query";

import AppNav from "@/components/AppNav";

interface Site { operator: string; contact: string }

async function getSite(): Promise<Site> {
  const r = await fetch("/v1/site");
  if (!r.ok) throw new Error(`site ${r.status}`);
  return r.json();
}

const H2 = "m-0 mt-2 text-[16px] leading-[22px] font-semibold tracking-normal";
const P = "m-0 text-[15px] leading-[22px]";

export default function Privacy() {
  const site = useQuery({ queryKey: ["site"], queryFn: getSite, staleTime: Infinity }).data;
  const who = site?.operator || "the people who run this site";

  return (
    <div className="grid h-full grid-rows-[auto_1fr] bg-bp-ground font-page text-[15px] text-bp-ink">
      <AppNav />
      <main className="overflow-y-auto">
        <article className="mx-auto flex max-w-[680px] flex-col gap-3 px-4 py-8">
          <h1 className="m-0 text-[22px] leading-7 font-bold tracking-normal [font-stretch:90%]">How your details are used</h1>
          <p className={P}>
            This site lets you find a business, ask it a question and book a time with it. This page says
            what is kept when you do, who sees it, and how to have it removed.
          </p>

          <h2 className={H2}>When you book</h2>
          <p className={P}>
            We keep your name, your phone number, your email address if you give one, the time you booked,
            and your answers to the questions the business asks. The business you booked with sees all of
            it, so it can prepare for you and reach you about the booking. Other businesses do not.
          </p>
          <p className={P}>
            If you give an email address, you are sent a confirmation, and a reminder when the business has
            switched reminders on. If you pay a deposit, the card details go to the payment company and are
            never seen or kept by this site.
          </p>

          <h2 className={H2}>When you ask a question</h2>
          <p className={P}>
            What you write in the chat is kept so the business can read it and so the chat can continue if
            you come back. An automatic assistant writes the replies. Do not put anything in the chat that
            you would not tell the business itself.
          </p>

          <h2 className={H2}>What your device keeps</h2>
          <p className={P}>
            One cookie tells this site that a booking was made from your browser, so that Your bookings can
            show it to you and let you cancel it. If you sign in with Google, a second cookie keeps you
            signed in. The site counts how many times a page is opened and which of its buttons are
            pressed; those counts say nothing about who you are. The map and the photos of a business come
            from Google.
          </p>

          <h2 className={H2}>Seeing, changing and removing your details</h2>
          <p className={P}>
            Your bookings shows the bookings made from your browser or your Google account, and you can
            cancel one there. To have your details removed, ask the business you booked with: it can delete
            everything it holds about you.
            {site?.contact ? (
              <> You can also write to {who} at <a href={`mailto:${site.contact}`} className="underline underline-offset-2">{site.contact}</a>.</>
            ) : null}
          </p>

          <h2 className={H2}>Who runs this site</h2>
          <p className={P}>
            {site?.operator
              ? `${site.operator} runs this site and keeps the details described here on behalf of each business.`
              : "The people who run this site keep the details described here on behalf of each business."}
            {" "}They are not sold, and they are not used to advertise to you.
          </p>
        </article>
      </main>
    </div>
  );
}

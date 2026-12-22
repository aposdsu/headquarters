"use client";

import { useState } from "react";
import { AnnouncementBannerStrip } from "@/components/announcement-banner";
import {
  PopupBody,
  PopupCloseMark,
  PopupFooter,
  PopupHeader,
} from "@/components/announcement-popup";
import { Button } from "@/components/ui/button";
import {
  BannerSection,
  OptionalSection,
  PopupSection,
  type BannerState,
  type PopupState,
} from "@/app/(app)/(shell)/announcements/manage/window-fields";
import type { When } from "@/lib/announcement-windows";

// The examples themselves are a client component: their handlers are
// functions, which a server page can't pass down.

const TODAY = "2027-03-18";
const NOW: When = { date: TODAY, time: 12 * 60 };
const TOMORROW: When = { date: "2027-03-19", time: 12 * 60 };
const AUDIENCE_LINE = "Sent to everyone";
const NOTHING = () => {};

const OPENED_BANNER: BannerState = {
  on: true,
  text: "Rush week starts Monday",
  textTouched: true,
  tone: "warning",
  window: { from: NOW, until: TOMORROW },
};
const OPENED_POPUP: PopupState = {
  on: true,
  title: "Rush week",
  text: "Everything you need to know about rush week.",
  textTouched: true,
  window: { from: NOW, until: TOMORROW },
};

export function AnnouncementExamples() {
  const [banner, setBanner] = useState(OPENED_BANNER);
  const [popup, setPopup] = useState(OPENED_POPUP);
  return (
    <main className="flex flex-col gap-8 p-4">
      <h1>Announcement examples</h1>

      <section
        data-testid="announcement-banner-tones"
        aria-label="Banner in each tone"
        className="flex flex-col gap-2"
      >
        {(["urgent", "warning", "notice"] as const).map((tone) => (
          <AnnouncementBannerStrip
            key={tone}
            tone={tone}
            poster="Avery Lin"
            execBoard={false}
            text="Rush week starts Monday"
            readItHref="#announcement"
            onClose={NOTHING}
          />
        ))}
      </section>

      <section
        data-testid="announcement-banner-exec-paging"
        aria-label="Banner from the executive board, with several live"
        className="flex flex-col gap-2"
      >
        <AnnouncementBannerStrip
          tone="urgent"
          poster="Avery Lin"
          execBoard
          text="Budget vote moved to Thursday, bring your laptop"
          readItHref="#announcement"
          position={{ at: 2, of: 3, onPrevious: NOTHING, onNext: NOTHING }}
          onClose={NOTHING}
        />
      </section>

      <section
        data-testid="announcement-popup-window"
        aria-label="Pop-up window with several pop-ups"
        className="flex flex-col overflow-hidden rounded-lg border border-border-default bg-canvas text-[0.9375rem] leading-5.5 shadow-overlay md:max-w-[560px] lg:text-sm lg:leading-5"
      >
        <PopupHeader title="News from the chapter" close={<PopupCloseMark />} />
        <div className="px-4 pb-4">
          <PopupBody
            popup={{
              title: "Rush week",
              text: "Everything you need to know about rush week.",
              poster: { name: "Avery Lin", initials: "AL", photoUrl: null },
              postedOn: "Thu, Mar 18",
              audienceLine: AUDIENCE_LINE,
              execBoard: true,
              image: null,
              cards: [],
            }}
          />
        </div>
        <PopupFooter
          paging={{ at: 1, of: 3, onPrevious: NOTHING, onNext: NOTHING }}
          close={<Button className="max-md:w-full">Close</Button>}
        />
      </section>

      <section
        data-testid="announcement-sections-off"
        aria-label="The form's optional sections, off"
        className="flex flex-col gap-2"
      >
        <OptionalSection title="Show a banner" open={false} onToggle={NOTHING}>
          {null}
        </OptionalSection>
        <OptionalSection
          title="Show a pop-up when members open HQ"
          open={false}
          onToggle={NOTHING}
        >
          {null}
        </OptionalSection>
      </section>

      <section
        data-testid="announcement-banner-section"
        aria-label="The form's banner section, open"
      >
        <OptionalSection title="Show a banner" open onToggle={NOTHING}>
          <BannerSection
            state={banner}
            onChange={setBanner}
            announcementText="Rush week starts Monday"
            poster="Avery Lin"
            execBoard={false}
            today={TODAY}
            now={NOW}
          />
        </OptionalSection>
      </section>

      <section
        data-testid="announcement-popup-section"
        aria-label="The form's pop-up section, open"
      >
        <OptionalSection
          title="Show a pop-up when members open HQ"
          open
          onToggle={NOTHING}
        >
          <PopupSection
            state={popup}
            onChange={setPopup}
            announcementText="Rush week starts Monday"
            poster={{ name: "Avery Lin", initials: "AL" }}
            execBoard={false}
            audienceLine={AUDIENCE_LINE}
            today={TODAY}
            now={NOW}
          />
        </OptionalSection>
      </section>
    </main>
  );
}

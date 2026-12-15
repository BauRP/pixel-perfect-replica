import { createFileRoute } from "@tanstack/react-router";
import { Check } from "lucide-react";
import { PageHeader, Section } from "@/components/sw/ui";
import { INSTRUMENTS, capitalize } from "@/lib/sw/catalog";
import {hasConditionalFermataDrumMapping,hasConditionalFermataEnsembleMapping,hasConditionalFermataTechniqueMapping,hasFermataInstrumentMapping} from "@/lib/sw/fermata-conditioning";
import { getSettingsSnapshot, toggleFavoriteInstrument, updateSettings, useSettings } from "@/lib/sw/settings";
import { notify } from "@/lib/sw/notify";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/studio/instruments")({
  head: () => ({ meta: [{ title: "Любимые инструменты — Studio" }, { name: "description", content: "Выбор любимых инструментов." }, { property: "og:title", content: "Любимые инструменты" }, { property: "og:description", content: "Выбор любимых инструментов." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary_large_image" }] }),
  component: Instruments,
});

function Instruments() {
  const s = useSettings();
  const toggle = (id: string) => {
    // A render-time settings snapshot may be stale if another Studio screen
    // changed favorites or exclusions immediately before this click.
    const snapshot=getSettingsSnapshot();
    if(!snapshot.favoriteInstrumentIds.includes(id)&&!hasFermataInstrumentMapping(id)){
      notify.error("Для этого инструмента пока нет подтверждённой поддержки музыкальным движком");return;
    }
    const r = toggleFavoriteInstrument(snapshot, id);
    if (r.conflict) { notify.error("Этот инструмент исключён в пункте 4 — сначала снимите исключение"); return; }
    if(!snapshot.favoriteInstrumentIds.includes(id)&&hasConditionalFermataDrumMapping(id)){
      notify.queued("Условный выбор: модель должна сгенерировать именно эти ударные. Неподходящая композиция не будет воспроизведена.");
    }
    if(!snapshot.favoriteInstrumentIds.includes(id)&&hasConditionalFermataEnsembleMapping(id)){
      notify.queued("Условный ансамбль: все указанные партии должны присутствовать в композиции. Максимум 6 партий; исключённые инструменты не добавляются.");
    }
    if(!snapshot.favoriteInstrumentIds.includes(id)&&hasConditionalFermataTechniqueMapping(id)){
      notify.queued("Условная техника: модель должна создать подходящую последовательность нот. Неподходящая музыка не воспроизводится.");
    }
    updateSettings((current) => toggleFavoriteInstrument(current, id).next);
  };
  return (
    <>
      <PageHeader title="Любимые инструменты" back subtitle={s.favoriteInstrumentIds.length ? `Выбрано: ${s.favoriteInstrumentIds.length}` : "По умолчанию — выбирает музыка"} />
      <div className="space-y-3 px-3 py-3">
        {s.favoriteInstrumentIds.length > 0 && (
          <button onClick={() => updateSettings((x) => ({ ...x, favoriteInstrumentIds: [] }))} className="min-h-12 text-sm font-semibold text-primary">Сбросить выбор</button>
        )}
        {INSTRUMENTS.map((c) => (
          <Section key={c.id} title={c.name}>
            <div className="flex flex-wrap gap-1.5 p-2.5">
              {c.items.map((i) => {
                const on = s.favoriteInstrumentIds.includes(i.id);
                const excluded = s.dislikes[i.id] === "excluded";
                const supported=hasFermataInstrumentMapping(i.id);
                return (
                  <button key={i.id} aria-pressed={on} onClick={() => toggle(i.id)}
                    className={cn("inline-flex min-h-11 items-center gap-1 rounded-full border px-2.5 text-xs",
                      on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background/40",
                      excluded && "line-through opacity-50")}>
                    {on && <Check className="size-4" />} {capitalize(i.name)}{!supported&&<span className="text-[10px]"> · пока не поддерживается</span>}{hasConditionalFermataDrumMapping(i.id)&&<span className="text-[10px]"> · условно</span>}{i.id==="i2-01"&&<span className="text-[10px]"> · GM пилообразный лид</span>}{i.id==="i2-05"&&<span className="text-[10px]"> · условно: арпеджио GM</span>}{i.id==="i2-06"&&<span className="text-[10px]"> · условно: повторяемая последовательность GM</span>}{i.id==="i2-07"&&<span className="text-[10px]"> · GM Synth Drum, один тембр</span>}{i.id==="i7-02"&&<span className="text-[10px]"> · условно: труба, тромбон, туба, кларнет, флейта</span>}{i.id==="i7-04"&&<span className="text-[10px]"> · условно: литавры, колокольчики, ксилофон</span>}
                  </button>
                );
              })}
            </div>
          </Section>
        ))}
      </div>
    </>
  );
}

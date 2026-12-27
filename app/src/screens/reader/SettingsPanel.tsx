import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import { resetLook, themes, type Settings } from "../../settings";
import Dropdown from "../../components/Dropdown";
import Slider from "../../components/Slider";
import Toggle from "../../components/Toggle";
import "./SettingsPanel.css";

const feedbackForm = "https://docs.google.com/forms/d/e/1FAIpQLSeja2ymZtDo_tCi4P2g4_c4NjahdpdU1B3YhD85WibXniqqzg/viewform?usp=pp_url&entry.1358451065=";

type SettingsPanelProps = {
  settings: Settings;
  onChange: (newSettings: Settings) => void;
};

function SettingsPanel({ settings, onChange }: SettingsPanelProps) {
  const [version, setVersion] = useState("");
  const [showRules, setShowRules] = useState(false);
  const ruleCount = settings.filters.length + settings.novelFilters.length + settings.swaps.length;

  useEffect(() => {
    loadVersion();
  }, []);

  async function loadVersion() {
    setVersion(await getVersion());
  }

  return (
    <div className="settings-panel">
      <div className="theme-buttons">
        {Object.keys(themes).map((name) => (
          <button key={name} disabled={settings.theme === name} onClick={() => onChange({ ...settings, theme: name })}>
            {name[0].toUpperCase() + name.slice(1)}
          </button>
        ))}
      </div>

      <Toggle
        label="Scroll"
        on={settings.readingMode === "scrolled"}
        onChange={(on) => onChange({ ...settings, readingMode: on ? "scrolled" : "paginated" })}
      />
      <Toggle
        label="Show time left"
        on={settings.showTimeLeft}
        onChange={(on) => onChange({ ...settings, showTimeLeft: on })}
      />

      <Slider
        label={`Text size: ${settings.fontSize}px`}
        min={12}
        max={32}
        value={settings.fontSize}
        onChange={(fontSize) => onChange({ ...settings, fontSize })}
      />
      <Slider
        label={`Margin: ${settings.margin}%`}
        min={0}
        max={20}
        value={settings.margin}
        onChange={(margin) => onChange({ ...settings, margin })}
      />
      <Slider
        label={`Line height: ${settings.lineHeight}`}
        min={1}
        max={2.2}
        step={0.1}
        value={settings.lineHeight}
        onChange={(lineHeight) => onChange({ ...settings, lineHeight })}
      />
      <Slider
        label={`Paragraph gap: ${settings.paragraphGap}`}
        min={0}
        max={2}
        step={0.1}
        value={settings.paragraphGap}
        onChange={(paragraphGap) => onChange({ ...settings, paragraphGap })}
      />
      <Slider
        label={`Reading speed: ${settings.wordsPerMinute} words a minute`}
        min={100}
        max={600}
        step={10}
        value={settings.wordsPerMinute}
        onChange={(wordsPerMinute) => onChange({ ...settings, wordsPerMinute })}
      />
      <div>
        Font:
        <Dropdown
          label="Font"
          value={settings.font}
          options={[
            { value: "Georgia, serif", label: "Serif" },
            { value: "system-ui, sans-serif", label: "Sans-serif" },
          ]}
          onChange={(picked) => onChange({ ...settings, font: picked })}
        />
      </div>

      {ruleCount > 0 && (
        <button onClick={() => setShowRules(true)}>Hidden & replaced words ({ruleCount})</button>
      )}

      {/* pops out over everything, same look as the "are you sure?" box */}
      {showRules && (
        <>
          <div className="backdrop" onClick={() => setShowRules(false)}></div>
          <div
            className="confirm rules"
            role="dialog"
            aria-modal="true"
            aria-label="Hidden and replaced words"
            onKeyDown={(e) => e.key === "Escape" && setShowRules(false)}
          >
            {settings.filters.length + settings.novelFilters.length > 0 && <strong>Hidden lines</strong>}
            {settings.filters.map((phrase, i) => (
              <div className="swap-row" key={"all" + i}>
                <span>“{phrase}” · whole library</span>
                <button aria-label="Remove" onClick={() => onChange({ ...settings, filters: settings.filters.filter((_, j) => j !== i) })}>✕</button>
              </div>
            ))}
            {settings.novelFilters.map((hide, i) => (
              <div className="swap-row" key={"one" + i}>
                <span>“{hide.find}” · one title</span>
                <button aria-label="Remove" onClick={() => onChange({ ...settings, novelFilters: settings.novelFilters.filter((_, j) => j !== i) })}>✕</button>
              </div>
            ))}

            {settings.swaps.length > 0 && <strong>Replaced words</strong>}
            {settings.swaps.map((swap, i) => (
              <div className="swap-row" key={i}>
                <span>
                  “{swap.find}” → {swap.replace === "" ? "(deleted)" : `“${swap.replace}”`}
                  {swap.novel === undefined ? " · whole library" : " · one title"}
                </span>
                <button aria-label="Remove" onClick={() => onChange({ ...settings, swaps: settings.swaps.filter((_, j) => j !== i) })}>✕</button>
              </div>
            ))}

            <div className="confirm-buttons">
              <button autoFocus onClick={() => setShowRules(false)}>Close</button>
            </div>
          </div>
        </>
      )}

      <button onClick={() => onChange(resetLook(settings))}>Reset to default</button>

      <div className="about">
        <span>Nyxa {version}</span>
        <button onClick={() => openUrl(feedbackForm + version)}>Send feedback</button>
      </div>
    </div>
  );
}

export default SettingsPanel;

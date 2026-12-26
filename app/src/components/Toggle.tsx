import Tick from "./Tick";

type ToggleProps = {
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
};

// A button with a tick that's there or not
function Toggle({ label, on, onChange }: ToggleProps) {
  return (
    <button className="toggle" aria-pressed={on} onClick={() => onChange(!on)}>
      {label}
      <span className="tick">{on && <Tick />}</span>
    </button>
  );
}

export default Toggle;

// SPDX-License-Identifier: MPL-2.0
// Shared section details controls matching the Brightspace section editor:
// Section Title + "Hide Section Title from learners", Section Text + "Hide Section Text from learners", then "Shuffle questions in this section".
// The legacy display_section_line value has no modern Brightspace equivalent:
// it round-trips through QTI but is not editable here.

import type { Section } from "../model/types.js";
import { RichText } from "./RichText.js";

interface Props {
  section: Section;
  onChange: (s: Section) => void;
}

/** inverse of displaySectionName: checked means the title is hidden from learners */
export function HideSectionTitleCheckbox({ section, onChange }: Props) {
  return (
    <div className="check-line">
      <label>
        <input
          type="checkbox"
          checked={section.displaySectionName === false}
          onChange={(e) =>
            onChange({ ...section, displaySectionName: e.target.checked ? false : undefined })
          }
        />{" "}
        Hide Section Title from learners
      </label>
    </div>
  );
}

/** Section Text editor with the "Hide Section Text from learners" checkbox, shared by both section editing modes. */
export function SectionIntro({ section, onChange }: Props) {
  return (
    <label className="block">
      Section Text (optional)
      <RichText
        compact
        value={section.text ?? ""}
        onChange={(html) => onChange({ ...section, text: html || undefined })}
      />
    </label>
  );
}

/** inverse of the text visibility: checked means type_display_section=0 */
export function HideSectionTextCheckbox({ section, onChange }: Props) {
  return (
    <div className="check-line">
      <label>
        <input
          type="checkbox"
          checked={section.hideSectionText === true}
          onChange={(e) =>
            onChange({ ...section, hideSectionText: e.target.checked ? true : undefined })
          }
        />{" "}
        Hide Section Text from learners
      </label>
    </div>
  );
}

/** The shuffle checkbox, shared by both section editing modes. */
export function ShuffleQuestionsCheckbox({ section, onChange }: Props) {
  return (
    <div className="check-line">
      <label>
        <input
          type="checkbox"
          checked={section.shuffle === true}
          onChange={(e) => onChange({ ...section, shuffle: e.target.checked })}
        />{" "}
        Shuffle questions in this section
      </label>
    </div>
  );
}

/** read-only note for the legacy display_section_line value modern Brightspace no longer exposes */
export function SectionLegacyDisplayNote({ section }: { section: Section }) {
  if (section.displaySectionLine !== true) return null;
  return (
    <span
      className="hint-line"
      title="Legacy Brightspace display_section_line value. Modern Brightspace no longer exposes this setting; the imported value is preserved on QTI export."
    >
      Legacy section display setting preserved
    </span>
  );
}

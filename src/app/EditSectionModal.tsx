// SPDX-License-Identifier: MPL-2.0
// Modal for editing section details/settings; the draft applies only on Save.

import type { Section } from "../model/types.js";
import {
  HideSectionTextCheckbox,
  HideSectionTitleCheckbox,
  SectionIntro,
  SectionLegacyDisplayNote,
  ShuffleQuestionsCheckbox,
} from "../editor/SectionDetails.js";

interface EditSectionModalProps {
  draft: Section;
  onDraftChange: (s: Section) => void;
  onSave: () => void;
  onCancel: () => void;
}

/** Modal wrapper for editing a single section from preview mode. */
export function EditSectionModal({
  draft,
  onDraftChange,
  onSave,
  onCancel,
}: EditSectionModalProps) {
  return (
    <div className="modal-backdrop">
      <div className="modal" role="dialog" aria-modal="true" aria-label="Edit section">
        <label className="block">
          Section Title
          <input
            className="section-title-input"
            placeholder="Section title"
            value={draft.title}
            onChange={(e) => onDraftChange({ ...draft, title: e.target.value })}
          />
        </label>
        <HideSectionTitleCheckbox section={draft} onChange={onDraftChange} />
        <SectionIntro section={draft} onChange={onDraftChange} />
        <HideSectionTextCheckbox section={draft} onChange={onDraftChange} />
        <ShuffleQuestionsCheckbox section={draft} onChange={onDraftChange} />
        <SectionLegacyDisplayNote section={draft} />
        <div className="modal-actions">
          <button type="button" className="primary" onClick={onSave}>
            Save changes
          </button>
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

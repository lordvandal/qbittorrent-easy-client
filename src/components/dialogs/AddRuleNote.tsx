import React from 'react';
import type { AddRule } from '../../types/addRule';
import { getMessage } from '../../tools/i18n';

/** Why the fields below are not empty */
const AddRuleNote = ({ rule, several }: { rule?: AddRule; several: boolean }) => {
  if (!rule && !several) return null;
  return (
    <p className="hint">
      {rule ? getMessage('addRuleApplied', rule.site) : getMessage('addRuleEach')}
    </p>
  );
};

export default AddRuleNote;

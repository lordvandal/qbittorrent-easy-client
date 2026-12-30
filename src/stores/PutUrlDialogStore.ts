import { types } from 'mobx-state-tree';
import BaseDialogStore from './BaseDialogStore';

const PutUrlDialogStore = types.compose(
  'PutUrlDialogStore',
  BaseDialogStore,
  types.model({
    type: types.literal('putUrl'),
    /** A link to start with: a magnet clicked on a page */
    url: types.optional(types.string, ''),
  })
);

export default PutUrlDialogStore;

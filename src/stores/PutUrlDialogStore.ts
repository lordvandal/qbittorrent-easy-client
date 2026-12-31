import { types } from 'mobx-state-tree';
import BaseDialogStore from './BaseDialogStore';

const PutUrlDialogStore = types.compose(
  'PutUrlDialogStore',
  BaseDialogStore,
  types.model({
    type: types.literal('putUrl'),
    /** A link to start with: a magnet clicked on a page */
    url: types.optional(types.string, ''),
    /** The page it was found on */
    pageUrl: types.optional(types.string, ''),
    /** The search plugin that found it, and fetches it */
    downloader: types.optional(types.string, ''),
    /** In bytes, when the search told it */
    size: types.optional(types.number, 0),
    /** Start with what is in the clipboard */
    paste: types.optional(types.boolean, false),
  })
);

export default PutUrlDialogStore;

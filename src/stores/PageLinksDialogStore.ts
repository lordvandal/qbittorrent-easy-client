import { types } from 'mobx-state-tree';
import BaseDialogStore from './BaseDialogStore';

const PageLinksDialogStore = types.compose(
  'PageLinksDialogStore',
  BaseDialogStore,
  types.model({
    type: types.literal('pageLinks'),
    /** The tab to read; none is the one on screen */
    tabId: types.maybe(types.number),
  })
);

export default PageLinksDialogStore;

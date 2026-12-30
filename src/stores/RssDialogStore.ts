import { types } from 'mobx-state-tree';
import BaseDialogStore from './BaseDialogStore';

const RssDialogStore = types.compose(
  'RssDialogStore',
  BaseDialogStore,
  types.model({
    type: types.literal('rss'),
  })
);

export default RssDialogStore;

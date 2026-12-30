import { types } from 'mobx-state-tree';
import BaseDialogStore from './BaseDialogStore';

const CommentDialogStore = types.compose(
  'CommentDialogStore',
  BaseDialogStore,
  types.model({
    type: types.literal('comment'),
    torrentIds: types.array(types.number),
  })
);

export default CommentDialogStore;

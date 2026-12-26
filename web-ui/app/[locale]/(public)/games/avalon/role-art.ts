import type { AvalonRole } from './avalon-types';
import cardBack from './art/card-back.webp';
import questSuccess from './art/quest-success.webp';
import questFail from './art/quest-fail.webp';
import voteApprove from './art/vote-approve.webp';
import voteReject from './art/vote-reject.webp';
import hall from './art/hall.webp';
import winGood from './art/win-good.webp';
import winEvil from './art/win-evil.webp';
import merlin from './art/merlin.webp';
import merlinFace from './art/merlin-face.webp';
import percival from './art/percival.webp';
import percivalFace from './art/percival-face.webp';
import loyalServant from './art/loyal_servant.webp';
import loyalServantFace from './art/loyal_servant-face.webp';
import assassin from './art/assassin.webp';
import assassinFace from './art/assassin-face.webp';
import morgana from './art/morgana.webp';
import morganaFace from './art/morgana-face.webp';
import mordred from './art/mordred.webp';
import mordredFace from './art/mordred-face.webp';
import oberon from './art/oberon.webp';
import oberonFace from './art/oberon-face.webp';
import minion from './art/minion.webp';
import minionFace from './art/minion-face.webp';

/// 卡背（身分卡與任務卡共用）、任務卡正面
export const CARD_ART = { back: cardBack, success: questSuccess, fail: questFail };

/// 投票代幣（只放表決鈕；座位上的投票結果太小看不出劍斷了沒，用顏色加拇指）
export const VOTE_ART = { approve: voteApprove, reject: voteReject };

/// 對局背景、結局橫幅
export const SCENE_ART = { hall, good: winGood, evil: winEvil };

/// 角色立繪與頭像。⚠️ 會洩漏身分：只能出現在自己的身分卡與結局畫面，不能放在桌上的座位
export const ROLE_ART: Record<AvalonRole, { portrait: string; face: string }> = {
    merlin: { portrait: merlin, face: merlinFace },
    percival: { portrait: percival, face: percivalFace },
    loyal_servant: { portrait: loyalServant, face: loyalServantFace },
    assassin: { portrait: assassin, face: assassinFace },
    morgana: { portrait: morgana, face: morganaFace },
    mordred: { portrait: mordred, face: mordredFace },
    oberon: { portrait: oberon, face: oberonFace },
    minion: { portrait: minion, face: minionFace },
};

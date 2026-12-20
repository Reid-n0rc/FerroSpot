// The Networks card's *Change reflector* button (#241): opens the YSF link
// control in a sheet. Shown to someone signed in while YSF is on; a viewer
// can't change links (decision 53), so sees no button.
import { useCallback, useState } from 'react'
import { useSignedIn } from '../auth/session.ts'
import { t } from '../i18n/index.ts'
import Icon from '../icons.tsx'
import Sheet from '../Sheet.tsx'
import LazyLinkControl from './LazyLinkControl.tsx'

export default function ChangeReflector({ ysfOn }: { ysfOn: boolean }) {
  const signedIn = useSignedIn()
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  if (!signedIn || !ysfOn) return null
  return (
    <>
      <button type="button" className="button" aria-haspopup="dialog" onClick={() => setOpen(true)} data-testid="change-reflector">
        <Icon name="link" />
        {t('links.change')}
      </button>
      {open && (
        <Sheet title={t('links.changeTitle')} onClose={close} testId="change-reflector-sheet">
          <LazyLinkControl mode="ysf" />
        </Sheet>
      )}
    </>
  )
}

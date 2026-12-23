import Button from '@mui/material/Button';
import { MessagePage } from '../components/MessagePage';

/** Shown when a page throws while rendering. React Router logs the error itself. */
export function RouteErrorPage() {
  return (
    <div role="alert">
      <title>Something went wrong | Krikbuzz Live</title>
      <MessagePage
        title="This page couldn’t be shown"
        description="An unexpected error stopped it from loading. Reloading usually fixes this."
        action={
          <Button variant="contained" onClick={() => window.location.reload()}>
            Reload page
          </Button>
        }
      />
    </div>
  );
}

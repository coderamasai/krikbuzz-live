import Button from '@mui/material/Button';
import { Link } from 'react-router';
import { MessagePage } from '../components/MessagePage';

export function NotFoundPage() {
  return (
    <>
      <title>Page not found | Krikbuzz Live</title>
      <MessagePage
        title="Page not found"
        description="This address doesn’t match any page. It may have been mistyped or moved."
        action={
          <Button component={Link} to="/" variant="contained">
            Go to match centre
          </Button>
        }
      />
    </>
  );
}

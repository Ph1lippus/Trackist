import React, { useCallback } from 'react'
import { Plus } from 'lucide-react'
import useAddToListStore, { type AddToListMedia } from '../../stores/addToListStore'

interface AddToListButtonProps {
    item: AddToListMedia
    className?: string
    title?: string
}

const AddToListButton: React.FC<AddToListButtonProps> = ({
    item,
    className = 'detail-page__icon-btn',
    title = 'Add to list',
}) => {
    const open = useAddToListStore((state) => state.open)
    const handleClick = useCallback(() => open(item), [open, item])

    return (
        <button className={className} onClick={handleClick} title={title} aria-label={title}>
            <Plus size={18} />
        </button>
    )
}

export default React.memo(AddToListButton)
